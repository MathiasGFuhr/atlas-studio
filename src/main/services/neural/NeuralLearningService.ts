import { createHash } from 'node:crypto'
import type { AiStudioMemoryItem } from '../../../shared/aiStudio/types'
import type { EditorProject, EditorTimeline } from '../../../shared/editor/types'
import { computeEditorTimelineHash, editorRepository } from '../../repositories/editorRepository'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { countEditorExecutions } from '../editor/EditorExecutionFence'
import { hasAnyNeuralFeatureOptIn,learningConsentId } from './NeuralAccessPolicy'
import { resolveNeuralOwner } from './NeuralIdentity'
import { listNeuralEditors } from './NeuralOwnership'

type Pattern = 'shorter' | 'longer'
interface Observation { pattern: Pattern; clipId: string }
interface AuthorizedObservation { owner: string; consent: string; before: EditorProject }
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
type Evidence={consent:string;shorter:string[];longer:string[];lastVersion:number;proposed:string[];fingerprints:Record<string,string>}
const evidenceKey=(owner:string,editorId:string)=>'atlas_neural:v1:learning:'+encodeURIComponent(owner)+':'+encodeURIComponent(editorId)
const fingerprint=(clip:EditorTimeline['clips'][number])=>hash(JSON.stringify([clip.assetId,clip.trackId,clip.inPoint,clip.outPoint,clip.locked??false]))
function readEvidence(owner:string,editorId:string):Evidence|null {
  try{
    const value=JSON.parse(String(getDb().prepare('SELECT value FROM app_settings WHERE key=?').get(evidenceKey(owner,editorId))?.value??'null')) as Evidence|null
    if(value&&typeof value.consent==='string'&&Array.isArray(value.shorter)&&Array.isArray(value.longer)&&Array.isArray(value.proposed)&&Number.isSafeInteger(value.lastVersion)&&value.fingerprints&&typeof value.fingerprints==='object')return value
  }catch{/* old or invalid evidence */}
  return null
}
function liveEvidence(value:Evidence,timeline:EditorTimeline,pattern:Pattern):string[]{
  const actual=new Map(timeline.clips.map(c=>[hash(c.id),fingerprint(c)]))
  return [...new Set(value[pattern])].filter(id=>actual.has(id)&&actual.get(id)===value.fingerprints[id]).slice(0,20)
}

/** Revalidar o estado canônico ao exibir/confirmar uma hipótese, mesmo se a edição
 * posterior foi undo, rebase ou ação que não gerou testemunho manual. Confirmadas
 * pelo usuário são decisões humanas e não são rebaixadas automaticamente. */
export function isNeuralLearningCandidateCurrent(item:AiStudioMemoryItem):boolean {
  if(item.status!=='candidate'||item.memoryValue?.neuralOrigin!=='manual_correction')return true
  try{
    const ref=/^neural_trim_v2:([a-zA-Z0-9_-]{1,96}):([a-f0-9-]{36}):(shorter|longer)$/.exec(item.sourceRefId??'')
    if(!ref||item.scope!=='project'||item.sourceKind!=='manual_edit')return false
    const [,editorId,consent,rawPattern]=ref
    const pattern=rawPattern as Pattern
    const binding=listNeuralEditors(item.ownerUserId).find(p=>p.id===editorId&&p.musicProjectId===item.projectId&&p.channelId===item.channelId)
    if(!binding)return false
    const value=readEvidence(item.ownerUserId,binding.id),project=editorRepository.getProject(binding.id)
    if(!value||value.consent!==consent||!project)return false
    const opposite=pattern==='shorter'?'longer':'shorter'
    return liveEvidence(value,project.timeline,pattern).length>=3&&liveEvidence(value,project.timeline,opposite).length===0
  }catch{return false}
}
const withoutTiming = (clip: EditorTimeline['clips'][number]) => {
  return {...clip,start:0,inPoint:0,outPoint:0}
}

/** Apenas um ajuste de duração de plano visual, sem mudança de faixa, mídia, áudio,
 * locks ou qualquer outra propriedade. Não aprende por mudanças genéricas ou rebase da IA. */
export function detectManualTrim(before: EditorTimeline, after: EditorTimeline): Observation | null {
  const {clips:a,...restA}=before, {clips:b,...restB}=after
  if (a.length!==b.length || JSON.stringify(restA)!==JSON.stringify(restB)) return null
  const changes=a.filter((clip,i)=>JSON.stringify(clip)!==JSON.stringify(b[i]))
  if (changes.length!==1) return null
  const old=changes[0]!, next=b.find(c=>c.id===old.id)
  if (!next || old.role!=='media' || old.locked || before.tracks.find(t=>t.id===old.trackId)?.kind!=='video' ||
      before.tracks.find(t=>t.id===old.trackId)?.locked || JSON.stringify(withoutTiming(old))!==JSON.stringify(withoutTiming(next))) return null
  const from=old.outPoint-old.inPoint, to=next.outPoint-next.inPoint
  if (!Number.isFinite(from)||!Number.isFinite(to)||from<=0||to<=0||Math.abs(to-from)<Math.max(.25,from*.1)) return null
  return {clipId:old.id,pattern:to<from?'shorter':'longer'}
}

/** Resolver consentimento antes do commit; o testemunho da UI só é precondição de revisão, não de identidade. */
export async function beginManualObservation(editorId:string,baseHash:unknown): Promise<AuthorizedObservation|null> {
  try {
    if(typeof baseHash!=='string'||!/^[a-f0-9]{64}$/.test(baseHash)||!hasAnyNeuralFeatureOptIn('learning')||countEditorExecutions(editorId)>0) return null
    const owner=await resolveNeuralOwner()
    const consent=owner && learningConsentId(owner)
    if(!owner||!consent||!listNeuralEditors(owner).some(p=>p.id===editorId)||countEditorExecutions(editorId)>0) return null
    const before=editorRepository.getProject(editorId)
    return before && computeEditorTimelineHash(before.timeline)===baseHash ? {owner,consent,before}:null
  } catch{return null}
}

/** Após commit real. Registra só hashes de clipes distintos e revisões, sem timeline ou arquivos.
 * Três observações consistentes geram UMA hipótese de projeto, sempre candidata. */
export function observeCommittedManualEdit(authorized: AuthorizedObservation|null,after:EditorProject|null): void {
  try {
    if(!authorized||!after) return
    const {owner,consent,before}=authorized
    if(learningConsentId(owner)!==consent||after.id!==before.id||after.timelineVersion!==(before.timelineVersion??0)+1||countEditorExecutions(after.id)>0) return
    const binding=listNeuralEditors(owner).find(p=>p.id===after.id)
    if(!binding) return
    const actual=editorRepository.getProject(after.id)
    if(!actual||actual.timelineVersion!==after.timelineVersion||computeEditorTimelineHash(actual.timeline)!==computeEditorTimelineHash(after.timeline)) return
    const observation=detectManualTrim(before.timeline,after.timeline)
    if(!observation) return
    if(!/^[a-zA-Z0-9_-]{1,96}$/.test(after.id))return
    const db=getDb(), key=evidenceKey(owner,after.id)
    const prior=readEvidence(owner,after.id)
    const value:Evidence=prior?.consent===consent?prior:{consent,shorter:[],longer:[],lastVersion:0,proposed:[],fingerprints:{}}
    if(value.lastVersion>=after.timelineVersion)return
    // Prune stale observations against the exact saved baseline, including undo
    // or replacement done by a non-observed action between manual gestures.
    value.shorter=liveEvidence(value,before.timeline,'shorter')
    value.longer=liveEvidence(value,before.timeline,'longer')
    const clipKey=hash(observation.clipId), next=after.timeline.clips.find(c=>c.id===observation.clipId)
    if(!next)return
    const wasShort=value.shorter.includes(clipKey),wasLong=value.longer.includes(clipKey)
    if((wasShort&&observation.pattern==='longer')||(wasLong&&observation.pattern==='shorter')){
      value.shorter=value.shorter.filter(id=>id!==clipKey);value.longer=value.longer.filter(id=>id!==clipKey)
    }else{
      if(!wasShort&&!wasLong)value[observation.pattern]=[...value[observation.pattern],clipKey].slice(0,20)
      value.fingerprints[clipKey]=fingerprint(next)
    }
    value.fingerprints=Object.fromEntries([...value.shorter,...value.longer].map(id=>[id,value.fingerprints[id]!]))
    value.lastVersion=after.timelineVersion
    const opposite=observation.pattern==='shorter'?'longer':'shorter'
    const memoryKey=observation.pattern==='shorter'?'Hipótese: planos mais concisos':'Hipótese: planos mais longos'
    if(value[observation.pattern].length>=3&&value[opposite].length===0&&!value.proposed.includes(observation.pattern)) {
      // Uma rejeição/exclusão anterior não é recriada automaticamente, mesmo após novo opt-in.
      const existing=db.prepare("SELECT id FROM ai_studio_memory_items WHERE owner_user_id=? AND scope='project' AND project_id=? AND memory_key=? LIMIT 1").get(owner,binding.musicProjectId,memoryKey)
      if(!existing) aiStudioRepository.recordMemoryItem({ownerUserId:owner,scope:'project',projectId:binding.musicProjectId,channelId:binding.channelId,category:'Ajustes manuais',memoryKey,
        memoryValue:{rule:observation.pattern==='shorter'?'Em pelo menos três planos distintos neste projeto, o ajuste manual encurtou a duração. Hipótese para revisar: preferir cortes mais concisos quando coerentes com a música.':'Em pelo menos três planos distintos neste projeto, o ajuste manual aumentou a duração. Hipótese para revisar: sustentar planos por mais tempo quando coerente com a música.',neuralOrigin:'manual_correction'},
        sourceKind:'manual_edit',sourceRefId:'neural_trim_v2:'+after.id+':'+consent+':'+observation.pattern,status:'candidate'})
      value.proposed.push(observation.pattern)
    }
    db.prepare('INSERT INTO app_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value))
    if(!requestDatabasePersistSoon()) db.persist()
  } catch { /* aprendizagem não afeta o trabalho salvo */ }
}
