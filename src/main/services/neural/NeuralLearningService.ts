import { createHash } from 'node:crypto'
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
    const db=getDb(), key='atlas_neural:v1:learning:'+encodeURIComponent(owner)+':'+encodeURIComponent(after.id)
    type Evidence={consent:string; shorter:string[]; longer:string[]; lastVersion:number; proposed:string[]}
    let value:Evidence={consent,shorter:[],longer:[],lastVersion:0,proposed:[]}
    try {
      const prior=JSON.parse(String(db.prepare('SELECT value FROM app_settings WHERE key=?').get(key)?.value??'null')) as Evidence|null
      if(prior?.consent===consent&&Array.isArray(prior.shorter)&&Array.isArray(prior.longer)&&Array.isArray(prior.proposed)&&Number.isInteger(prior.lastVersion)) value=prior
    } catch { /* ciclo independente */ }
    if(value.lastVersion>=after.timelineVersion) return
    const clipKey=hash(observation.clipId)
    if(value.shorter.includes(clipKey)||value.longer.includes(clipKey)) return
    value[observation.pattern]=[...value[observation.pattern],clipKey].slice(0,20)
    value.lastVersion=after.timelineVersion
    const opposite=observation.pattern==='shorter'?'longer':'shorter'
    const memoryKey=observation.pattern==='shorter'?'Hipótese: planos mais concisos':'Hipótese: planos mais longos'
    if(value[observation.pattern].length>=3&&value[opposite].length===0&&!value.proposed.includes(observation.pattern)) {
      // Uma rejeição/exclusão anterior não é recriada automaticamente, mesmo após novo opt-in.
      const existing=db.prepare("SELECT id FROM ai_studio_memory_items WHERE owner_user_id=? AND scope='project' AND project_id=? AND memory_key=? LIMIT 1").get(owner,binding.musicProjectId,memoryKey)
      if(!existing) aiStudioRepository.recordMemoryItem({ownerUserId:owner,scope:'project',projectId:binding.musicProjectId,channelId:binding.channelId,category:'Ajustes manuais',memoryKey,
        memoryValue:{rule:observation.pattern==='shorter'?'Em pelo menos três planos distintos neste projeto, o ajuste manual encurtou a duração. Hipótese para revisar: preferir cortes mais concisos quando coerentes com a música.':'Em pelo menos três planos distintos neste projeto, o ajuste manual aumentou a duração. Hipótese para revisar: sustentar planos por mais tempo quando coerente com a música.',neuralOrigin:'manual_correction'},
        sourceKind:'manual_edit',status:'candidate'})
      value.proposed.push(observation.pattern)
    }
    db.prepare('INSERT INTO app_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value))
    if(!requestDatabasePersistSoon()) db.persist()
  } catch { /* aprendizagem não afeta o trabalho salvo */ }
}
