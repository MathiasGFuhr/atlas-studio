import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import type { NeuralVisionInspection, NeuralVisionInspectionInput } from '../../../shared/neural/contracts'
import { parseFfmpegSignalstatsOutput } from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import { getDb } from '../../db/database'
import { getUserDataPath } from '../../paths'
import { runFfmpegResult } from '../audio/ffmpeg'
import { hasDangerousPathSyntax,isPathInsideCanonicalRoot } from '../security/networkAndPathGuards'
import { countEditorExecutions } from '../editor/EditorExecutionFence'
import { neuralVisionConsentId,requireNeuralEnabled } from './NeuralAccessPolicy'
import { resolveNeuralOwner } from './NeuralIdentity'
import { listNeuralEditors } from './NeuralOwnership'

const MAX_BYTES=64*1024*1024
const ID=/^[a-zA-Z0-9_-]{1,96}$/
const MAX_SEC=8
let running=false
type Runner=typeof runFfmpegResult

function authorizedAsset(owner:string,input:NeuralVisionInspectionInput):string {
  if(!listNeuralEditors(owner).some(p=>p.id===input.editorProjectId))throw new Error('Editor não autorizado.')
  const asset=getDb().prepare('SELECT kind,source_path FROM editor_assets WHERE project_id=? AND id=?').get(input.editorProjectId,input.assetId)
  if(asset?.kind!=='video'||typeof asset.source_path!=='string')throw new Error('Vídeo não autorizado.')
  return asset.source_path
}

/** Read-only, file owned by managed editor project; no arbitrary path from renderer.
 * Never inspect symlinks outside this exact project or playlist/URL inputs. */
async function snapshotLocalMp4(projectId:string,source:string):Promise<{bytes:Buffer;fingerprint:string;resolved:string}>{
  if(!ID.test(projectId)||hasDangerousPathSyntax(source)||!path.isAbsolute(source)||!['.mp4','.mov'].includes(path.extname(source).toLowerCase()))throw new Error('Amostra requer MP4/MOV local do Editor.')
  const rootPath=path.join(getUserDataPath(),'editor')
  if(hasDangerousPathSyntax(rootPath))throw new Error('Raiz do Editor não local.')
  // Refuse the lexical path before resolving it; no probing foreign or UNC names.
  const requestedRoot=path.resolve(rootPath,projectId)
  if(!isPathInsideCanonicalRoot(path.resolve(source),requestedRoot))throw new Error('Arquivo fora da pasta gerenciada do projeto.')
  // Reject junction/symlink components in the managed subtree before following
  // them; canonical containment is checked again after this preflight.
  if((await fs.lstat(rootPath)).isSymbolicLink())throw new Error('Raiz vinculada não autorizada.')
  let cursor=rootPath
  for(const part of [projectId,...path.relative(requestedRoot,path.resolve(source)).split(path.sep).filter(Boolean)]){
    cursor=path.join(cursor,part)
    if((await fs.lstat(cursor)).isSymbolicLink())throw new Error('Vínculo simbólico não autorizado.')
  }
  const base=await fs.realpath(rootPath), root=await fs.realpath(requestedRoot), resolved=await fs.realpath(source)
  if(hasDangerousPathSyntax(base)||hasDangerousPathSyntax(root)||hasDangerousPathSyntax(resolved)||
     path.relative(path.join(base,projectId),root)!==''||!isPathInsideCanonicalRoot(resolved,root)||resolved===root)throw new Error('Caminho do arquivo não autorizado.')
  const handle=await fs.open(resolved,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0))
  try{
    const before=await handle.stat()
    const stamp=(st:typeof before)=>[st.dev,st.ino,st.size,st.mtimeMs,st.ctimeMs].join(':')
    if(!before.isFile()||before.size<=0||before.size>MAX_BYTES)throw new Error('Amostra requer arquivo regular de até 64 MiB.')
    const bytes=Buffer.alloc(before.size)
    let offset=0
    while(offset<bytes.length){
      const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset)
      if(!bytesRead)throw new Error('Arquivo alterado durante a leitura.')
      offset+=bytesRead
    }
    const after=await handle.stat(), current=await fs.stat(resolved)
    if(stamp(before)!==stamp(after)||stamp(before)!==stamp(current)||await fs.realpath(source)!==resolved)throw new Error('Arquivo alterado durante a leitura.')
    return {bytes,fingerprint:stamp(before),resolved}
  }finally{await handle.close()}
}

export function parseNeuralVisionSamples(stdout:string):Omit<NeuralVisionInspection,'assetId'|'sourceSha256'|'inspection'> {
  const timestamps=[...stdout.matchAll(/^frame:\s*\d+\s+pts:\s*-?\d+\s+pts_time:([\d.]+)\s*$/gm)].map(m=>Number(m[1]))
  const metrics=parseFfmpegSignalstatsOutput(stdout)
  const fields=[metrics.meanLuma,metrics.contrastSpread,metrics.meanSaturation]
  if(!timestamps.length||timestamps.length>MAX_SEC*4||timestamps.some((t,i)=>!Number.isFinite(t)||t<0||t>=MAX_SEC||(i>0&&t<=timestamps[i-1]!))||fields.some(v=>v===null||!Number.isFinite(v)||v<0||v>255))
    throw new Error('Não há amostras técnicas válidas.')
  // Require each sample to have its own Y/SAT evidence; a truncated log is not coverage.
  if(['YAVG','YMIN','YMAX','SATAVG'].some(key=>[...stdout.matchAll(new RegExp('^lavfi\\.signalstats\\.'+key+'=','gm'))].length!==timestamps.length))throw new Error('Cobertura de amostras incompleta.')
  return {sampleCount:timestamps.length,firstSampleSec:timestamps[0]!,lastSampleSec:timestamps.at(-1)!,meanLuma:metrics.meanLuma!,contrastSpread:metrics.contrastSpread!,meanSaturation:metrics.meanSaturation!}
}

/** Uma ação humana, um vídeo, um trecho de no máximo oito segundos, sem frames
 * persistidos, provider, alteração de timeline ou criação de memória. */
export async function inspectNeuralVideo(authenticatedOwner:unknown,input:NeuralVisionInspectionInput,run:Runner=runFfmpegResult):Promise<NeuralVisionInspection>{
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  const consent=neuralVisionConsentId(owner)
  if(!consent||input.confirmLocalInspection!==true)throw new Error('Autorize expressamente esta inspeção local.')
  if(running||countEditorExecutions(input.editorProjectId)>0)throw new Error('Há outra inspeção ou edição em andamento.')
  const source=authorizedAsset(owner,input)
  running=true
  let dir:string|null=null,report:NeuralVisionInspection|undefined,cleanupFailed=false
  try{
    const snapshot=await snapshotLocalMp4(input.editorProjectId,source)
    if(await resolveNeuralOwner()!==owner||neuralVisionConsentId(owner)!==consent||authorizedAsset(owner,input)!==source||countEditorExecutions(input.editorProjectId)>0)throw new Error('Autorização ou mídia alterada.')
    const digest=createHash('sha256').update(snapshot.bytes).digest('hex')
    dir=await fs.mkdtemp(path.join(os.tmpdir(),'atlas-neural-vision-'))
    const file=path.join(dir,'sample.mp4')
    await fs.writeFile(file,snapshot.bytes,{mode:0o600,flag:'wx'})
    if(await resolveNeuralOwner()!==owner||neuralVisionConsentId(owner)!==consent||authorizedAsset(owner,input)!==source||countEditorExecutions(input.editorProjectId)>0)throw new Error('Autorização alterada.')
    // Explicit demuxer, external data references disabled, and no network protocol.
    const result=await run(['-nostdin','-hide_banner','-v','error','-max_alloc','67108864','-protocol_whitelist','file,pipe','-f','mov','-enable_drefs','0','-use_absolute_path','0','-threads','1','-i',file,
      '-t',String(MAX_SEC),'-map','0:v:0','-an','-sn','-dn','-filter_threads','1','-vf','trim=duration=8,fps=4,scale=240:-2,format=yuv420p,signalstats,metadata=print:file=-','-f','null','-'],{timeoutMs:15000,label:'Neural Vision · amostra local'})
    if(result.code!==0)throw new Error('Falha na inspeção local.')
    if(await resolveNeuralOwner()!==owner||neuralVisionConsentId(owner)!==consent||authorizedAsset(owner,input)!==source||countEditorExecutions(input.editorProjectId)>0)throw new Error('Autorização ou mídia alterada.')
    // Verify the exact file identity and bytes again; no stale result if replaced during decode.
    const final=await snapshotLocalMp4(input.editorProjectId,source)
    if(final.fingerprint!==snapshot.fingerprint||createHash('sha256').update(final.bytes).digest('hex')!==digest)throw new Error('Mídia alterada durante a inspeção.')
    if(await resolveNeuralOwner()!==owner||neuralVisionConsentId(owner)!==consent||authorizedAsset(owner,input)!==source||countEditorExecutions(input.editorProjectId)>0)throw new Error('Autorização alterada.')
    report={assetId:input.assetId,sourceSha256:digest,inspection:'sampled_local_metrics',...parseNeuralVisionSamples(result.stdout)}
  }catch{
    // Never surface absolute private paths or FFmpeg raw stderr in renderer.
    report=undefined
  }finally{
    try{if(dir)await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100})}catch{cleanupFailed=true}finally{running=false}
  }
  if(cleanupFailed)throw new Error('Não foi possível limpar a cópia temporária da inspeção.')
  if(!report)throw new Error('Não foi possível concluir a amostra local autorizada (MP4/MOV gerenciado, até 64 MiB e sem edição em andamento).')
  return report
}
