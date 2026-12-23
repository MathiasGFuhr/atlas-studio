import path from 'node:path'
import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'
import { ownerStationGate } from '../security/ownerStationGate'
import { getUserDataPath } from '../../paths'
import { resolveNeuralOwner } from './NeuralIdentity'
import { requireNeuralEnabled, neuralContextConsentId } from './NeuralAccessPolicy'
import { listNeuralScopeTargets, resolveNeuralTarget } from './NeuralOwnership'
import { assertNeuralActionSession } from './NeuralActionRuntime'
import { NeuralNoEffectError } from './families/types'
import { balanceNeuralOptions } from './NeuralProductionProposal'
import { productionMemory, rememberRefusal } from './NeuralProductionMemory'
import { NeuralProductionJournal, type ProductionRecord } from './NeuralProductionJournal'
import { NeuralProductionEngine, productionRequestId, type NeuralProductionPorts } from './NeuralProductionEngine'
import { isNeuralProductionId, neuralActionLane, parseNeuralProductionAction, type NeuralProductionScope,
  type NeuralProductionPlanView, type NeuralProductionWorkspace, type NeuralProductionStatusLine, type NeuralProductionOption,
  type NeuralProductionProjectQuery, type NeuralProductionProposeInput, type NeuralProductionConfirmInput,
  type NeuralProductionReconcileInput } from '../../../shared/neural/productionActions'
import { familyFor, NEURAL_ACTION_FAMILIES } from './families'
import { planNeuralRunPodBudget } from './NeuralRunPodTools'

let journal:NeuralProductionJournal|undefined
let showingConfirmation=false
function getJournal(){return journal??=new NeuralProductionJournal(path.join(getUserDataPath(),'atlas-neural-production-authorization.sqlite'))}
async function authorize(input:NeuralProductionProjectQuery):Promise<NeuralProductionScope>{
  await ownerStationGate.assertAllowed()
  const owner=requireNeuralEnabled(await resolveNeuralOwner(),input.expectedAccountId)
  resolveNeuralTarget(listNeuralScopeTargets(owner),'project',input.projectId)
  return {ownerUserId:owner,projectId:input.projectId}
}
function scopeInput(s:NeuralProductionScope):NeuralProductionProjectQuery{return {expectedAccountId:s.ownerUserId,projectId:s.projectId}}
const clean=(s:string,max=300)=>s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,max)
async function grant(scope:NeuralProductionScope):Promise<string>{
  await authorize(scopeInput(scope))
  return assertNeuralActionSession(scope.ownerUserId)
}
const ports:NeuralProductionPorts={
  grant,
  preview:async(s,a)=>familyFor(a).preview(s,a),
  dispatch:async(s,a,f,r,check)=>{
    try{return await familyFor(a).dispatch(s,a,f,r,check)}catch(error){
      if(error instanceof NeuralNoEffectError)rememberRefusal(s.ownerUserId,r.slice(productionRequestId('').length),error.message)
      throw error
    }
  },
  reconcile:async(s,a,id)=>familyFor(a).reconcile(s,a,id),
  recover:async(s,a,r)=>await familyFor(a).recover?.(s,a,r)??null,
}
function engine(){return new NeuralProductionEngine(getJournal(),ports)}
function view(record:ProductionRecord):NeuralProductionPlanView{
  const p=record.plan
  return {id:p.id,hash:p.hash,projectId:p.scope.projectId,actionKind:p.action.kind,lane:neuralActionLane(p.action),title:p.preview.title,
    detail:p.preview.detail,createdAt:p.createdAt,expiresAt:p.expiresAt,state:record.state,...(record.evidence?{evidence:record.evidence}:{})}
}
function validLines(value:NeuralProductionStatusLine[]):NeuralProductionStatusLine[]{
  return value.slice(0,30).map(x=>({label:clean(x.label,100),value:clean(x.value,500)}))
}
async function readSections(scope:NeuralProductionScope):Promise<NeuralProductionWorkspace['sections']>{
  const sections:NeuralProductionWorkspace['sections']=[]
  for(const {id:name,label,status:read} of NEURAL_ACTION_FAMILIES){
    if(!read)continue
    await authorize(scopeInput(scope))
    try{sections.push({name,label,lines:validLines(await read(scope)),available:true})}
    catch{sections.push({name,label,lines:[{label:'Estado',value:'Indisponível ou vínculo não comprovado.'}],available:false})}
    await authorize(scopeInput(scope))
  }
  return sections
}
/** Only private project summaries. Never pass options, IDs, journal entries or file paths to a provider. */
export async function readNeuralProductionContext(owner:string,projectId:string,consent:string):Promise<NeuralProductionWorkspace['sections']>{
  const assert=async()=>{const scope=await authorize({expectedAccountId:owner,projectId});
    if(neuralContextConsentId(owner)!==consent)throw Error('Autorização de contexto alterada.')
    return scope}
  const scope=await assert()
  const sections=await readSections(scope)
  await assert()
  return sections
}
export async function listNeuralProductionProjects(expectedAccountId:string){
  await ownerStationGate.assertAllowed()
  const owner=requireNeuralEnabled(await resolveNeuralOwner(),expectedAccountId)
  return listNeuralScopeTargets(owner).filter(x=>x.scope==='project'&&isNeuralProductionId(x.id))
    .slice(0,200).map(x=>({projectId:x.id!,label:clean(x.label,150)}))
}
/** For the mission planner, which runs in main behind the same authorization. */
export const authorizeNeuralProduction=authorize
export async function readNeuralProductionHistory(scope:NeuralProductionScope):Promise<NeuralProductionPlanView[]>{
  return (await getJournal().list(scope)).map(view)
}
/** The list is shared: every family gets a fair part of it, whatever its position in the registry. */
export async function readNeuralProductionOptions(scope:NeuralProductionScope):Promise<NeuralProductionOption[]>{
  const input=scopeInput(scope)
  const lists:NeuralProductionOption[][]=[]
  for(const {options:list} of NEURAL_ACTION_FAMILIES){
    if(!list)continue
    await authorize(input)
    const options:NeuralProductionOption[]=[]
    try{for(const x of (await list(scope)).slice(0,40)){
      const action=parseNeuralProductionAction(x.action)
      if(action)options.push({action,label:clean(x.label,160),detail:clean(x.detail,500)})
    }}catch{/* no options, no execution permission */}
    lists.push(options)
  }
  return balanceNeuralOptions(lists)
}
export async function readNeuralProductionProposalContext(owner:string,projectId:string,consent:string,generation:string){
  const assert=async()=>{
    const scope=await authorize({expectedAccountId:owner,projectId})
    if(neuralContextConsentId(owner)!==consent||await grant(scope)!==generation||neuralContextConsentId(owner)!==consent)
      throw Error('Autorização alterada.')
    return scope
  }
  const scope=await assert()
  const sections=await readSections(scope)
  const options=await readNeuralProductionOptions(scope)
  // Optional context: without it the proposal still works, only less informed.
  let memory:string[]=[]
  try{memory=productionMemory(owner,await getJournal().list(scope))}catch{/* history unavailable */}
  let mission:{text:string;next:NeuralProductionOption|null}|null=null
  try{mission=await (await import('./NeuralMissionRuntime')).describeNeuralMission(scope,options)}catch{/* no plan */}
  await assert()
  return {sections,options,memory,mission}
}
export async function getNeuralProductionWorkspace(input:NeuralProductionProjectQuery):Promise<NeuralProductionWorkspace>{
  const scope=await authorize(input)
  const sections=await readSections(scope)
  const options=await readNeuralProductionOptions(scope)
  let history:NeuralProductionPlanView[]=[]; let historyAvailable=true
  try{history=(await getJournal().list(scope)).map(view)}catch{historyAvailable=false}
  await authorize(input)
  return {projectId:scope.projectId,sections,options:historyAvailable?options:[],history,historyAvailable}
}
export async function getNeuralRunPodBudget(input:NeuralProductionProjectQuery&{maxUsd:number;maxMinutes:number}){
  const scope=await authorize(input)
  const lines=await planNeuralRunPodBudget(scope,{maxUsd:input.maxUsd,maxMinutes:input.maxMinutes})
  await authorize(input)
  return validLines(lines)
}
export async function proposeNeuralProductionAction(input:NeuralProductionProposeInput){
  const scope=await authorize(input)
  return view(await engine().propose(scope,input.action))
}
export async function confirmNeuralProductionAction(event:IpcMainInvokeEvent,input:NeuralProductionConfirmInput){
  if(showingConfirmation)throw Error('Já existe uma confirmação aberta.')
  showingConfirmation=true
  try{
    const scope=await authorize(input)
    const result=await engine().confirm(scope,input.planId,input.planHash,async plan=>{
      if(!event.senderFrame||event.senderFrame.parent!==null||event.sender.isDestroyed())throw Error('Confirmação exige janela principal.')
      const parent=BrowserWindow.fromWebContents(event.sender)
      if(!parent||parent.isDestroyed())throw Error('Janela indisponível.')
      const project=resolveNeuralTarget(listNeuralScopeTargets(scope.ownerUserId),'project',scope.projectId)
      const reply=await dialog.showMessageBox(parent,{
        title:'Atlas Neural — confirmar produção',type:'question',message:plan.preview.title+'?',
        detail:[`Projeto: ${clean(project.label,150)} · ${clean(scope.projectId,160)}`,...plan.preview.detail,
          'Esta confirmação autoriza somente o plano exibido. Resultado pendente/incerto nunca será reenviado automaticamente.'].join('\n\n'),
        buttons:['Cancelar','Confirmar somente esta ação'],defaultId:0,cancelId:0,noLink:true,
      })
      return !parent.isDestroyed()&&reply.response===1
    })
    await authorize(input)
    return view(result)
  }finally{showingConfirmation=false}
}
export async function reconcileNeuralProductionAction(input:NeuralProductionReconcileInput){
  const scope=await authorize(input)
  const result=await engine().reconcile(scope,input.planId)
  await authorize(input)
  return view(result)
}
/** Owner-supervised closure of an unproven result; evidence is searched first and nothing is resent. */
export async function closeNeuralProductionAction(event:IpcMainInvokeEvent,input:NeuralProductionReconcileInput){
  if(showingConfirmation)throw Error('Já existe uma confirmação aberta.')
  showingConfirmation=true
  try{
    const scope=await authorize(input)
    const result=await engine().close(scope,input.planId,async plan=>{
      if(!event.senderFrame||event.senderFrame.parent!==null||event.sender.isDestroyed())throw Error('Confirmação exige janela principal.')
      const parent=BrowserWindow.fromWebContents(event.sender)
      if(!parent||parent.isDestroyed())throw Error('Janela indisponível.')
      const reply=await dialog.showMessageBox(parent,{
        title:'Atlas Neural — encerrar registro sem comprovação',type:'warning',message:'Encerrar sem comprovação: '+plan.preview.title+'?',
        detail:'Nenhuma evidência canônica do resultado foi encontrada. Confira no provedor se houve geração, cobrança ou publicação antes de encerrar. O registro ficará como "encerrado sem comprovação" e novas ações deste tipo serão liberadas.',
        buttons:['Cancelar','Já conferi, encerrar registro'],defaultId:0,cancelId:0,noLink:true,
      })
      return !parent.isDestroyed()&&reply.response===1
    })
    await authorize(input)
    return view(result)
  }finally{showingConfirmation=false}
}
