import type { NeuralVisionQuery,NeuralVisionSnapshot } from '../../../shared/neural/contracts'
import { getDb } from '../../db/database'
import { isNeuralVisionEnabled,requireNeuralEnabled } from './NeuralAccessPolicy'
import { listNeuralEditors } from './NeuralOwnership'
const LIMIT=40
const num=(value:unknown):number|null=>typeof value==='number'&&Number.isFinite(value)&&value>0?value:null
/** V0: metadados já registrados do Editor, não inspeciona arquivo nem frames,
 * não pede FFmpeg, não envia mídia e não aprende preferências automaticamente. */
export function readNeuralVisionCatalog(authenticatedOwner:unknown,input:NeuralVisionQuery):NeuralVisionSnapshot{
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  if(!isNeuralVisionEnabled(owner))throw new Error('Inventário Neural Vision desativado.')
  const editors=listNeuralEditors(owner).map(p=>({id:p.id,name:p.name}))
  const selectedEditorId=input.editorProjectId??editors[0]?.id??null
  if(!selectedEditorId)return {editors,selectedEditorId:null,assets:[],total:0,nextOffset:null}
  if(!editors.some(p=>p.id===selectedEditorId))throw new Error('Editor não autorizado.')
  const offset=Math.max(0,input.offset??0)
  const db=getDb()
  const total=Number(db.prepare('SELECT COUNT(*) AS total FROM editor_assets WHERE project_id=?').get(selectedEditorId)?.total??0)
  const assets=db.prepare('SELECT id,name,kind,duration,width,height,fps,has_audio FROM editor_assets WHERE project_id=? ORDER BY created_at DESC,id LIMIT ? OFFSET ?').all(selectedEditorId,LIMIT,offset).map(row=>({
    id:String(row.id),name:String(row.name).slice(0,180),kind:String(row.kind),durationSec:num(row.duration),width:num(row.width),height:num(row.height),fps:num(row.fps),hasAudio:Number(row.has_audio)===1,inspection:'metadata_only_uninspected' as const,
  }))
  return {editors,selectedEditorId,assets,total,nextOffset:offset+LIMIT<total?offset+LIMIT:null}
}
