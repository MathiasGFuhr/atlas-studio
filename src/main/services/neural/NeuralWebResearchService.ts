import { createHash } from 'node:crypto'
import { z } from 'zod'
import { NEURAL_WEB_TOPICS, NEURAL_WEB_TOPIC_LABELS, type NeuralWebTopic, type NeuralWebResearchQuery, type NeuralWebResearchRequest, type NeuralWebResearchSnapshot, type NeuralWebBudgetInput, type NeuralWebCandidateInput, type NeuralWebReference } from '../../../shared/neural/contracts'
import { getDb, flushDatabasePersist } from '../../db/database'
import { CinematographicResearchService, type FetchLike } from '../creativeEngine/CinematographicResearchService'
import { validateSafeExternalDownloadUrl } from '../security/networkAndPathGuards'
import { requireNeuralEnabled, neuralWebConsentId } from './NeuralAccessPolicy'
import { resolveNeuralOwner } from './NeuralIdentity'
import { createNeuralMemory } from './NeuralMemoryLibrary'

const DAY = 86_400_000, TTL = 7 * DAY, MAX_BYTES = 64 * 1024
const DEFAULT_LIMIT = 2, MAX_LIMIT = 6, MIN_INTERVAL = 60_000
const BASE = 'https://en.wikipedia.org'
const SETTINGS = 'atlas_neural:v1:web:'
const THROTTLE_KEY = SETTINGS + 'global-throttle'
const queries: Record<NeuralWebTopic,string> = {
  editing:'Film editing',continuity:'Continuity editing',lighting:'Stage lighting',camera:'Camera movement cinematography',
  multicam:'Multiple-camera setup',music_video:'Music video',stage:'Stagecraft concert'
}
const digest = (s:string) => createHash('sha256').update(s).digest('hex')
const timestamp = z.number().int().nonnegative().max(8.64e15)
const iso = z.iso.datetime()
const sourceUrl = z.string().regex(/^https:\/\/en\.wikipedia\.org\/\?curid=[1-9]\d{0,14}$/)
const refSchema = z.object({
  id:z.string().regex(/^[a-f0-9]{64}$/), title:z.string().min(1).max(160), url:sourceUrl, accessedAt:iso,
  excerpt:z.string().max(600), suggestions:z.array(z.string().min(1).max(420)).max(3)
}).strict()
const entrySchema = z.object({ fetchedAt:timestamp, references:z.array(refSchema).max(3) }).strict()
const settingsSchema = z.object({
  version:z.literal(1), limit:z.number().int().min(1).max(MAX_LIMIT), attempts:z.array(timestamp).max(MAX_LIMIT),
  cache:z.partialRecord(z.enum(NEURAL_WEB_TOPICS),entrySchema)
}).strict()
type Settings = z.infer<typeof settingsSchema>
type CacheEntry = z.infer<typeof entrySchema>
const keyFor = (owner:string) => SETTINGS + 'account:' + encodeURIComponent(owner)
let inFlight = false

function readValue(key:string):unknown {
  const row=getDb().prepare('SELECT value FROM app_settings WHERE key=?').get(key)
  if (!row) return undefined
  if(typeof row.value!=='string') throw new Error('Registro de pesquisa inválido.')
  return JSON.parse(row.value)
}
function writeValue(key:string,value:unknown):void {
  const db=getDb()
  db.prepare('INSERT INTO app_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value))
  // Reserva deve sobreviver a restart, inclusive em falhas/timeout. Nunca fazer retry automático.
  db.persist()
  flushDatabasePersist()
}
const entryTtl=(entry:CacheEntry)=>entry.references.length?TTL:DAY
function readSettings(owner:string,now:number):Settings {
  const stored=readValue(keyFor(owner))
  const state:Settings=stored===undefined?{version:1,limit:DEFAULT_LIMIT,attempts:[],cache:{}}:settingsSchema.parse(stored)
  if(state.attempts.some(t=>t>now)||Object.values(state.cache).some(entry=>entry&&entry.fetchedAt>now))throw new Error('Relógio alterado; pesquisa pausada.')
  state.attempts=state.attempts.filter(t=>t>now-DAY)
  for(const topic of NEURAL_WEB_TOPICS){const entry=state.cache[topic];if(entry&&entry.fetchedAt+entryTtl(entry)<=now)delete state.cache[topic]}
  return state
}
function throttle():number {
  const value=readValue(THROTTLE_KEY)
  return value===undefined?0:timestamp.parse(value)
}
function validTopic(topic:unknown):topic is NeuralWebTopic {
  return typeof topic==='string'&&(NEURAL_WEB_TOPICS as readonly string[]).includes(topic)
}
function projectEntry(entry:CacheEntry|undefined,consent:string|null,now:number):NeuralWebResearchSnapshot['cache'] {
  if(!entry||!consent||entry.fetchedAt+entryTtl(entry)<=now)return null
  return {receipt:digest(JSON.stringify([consent,entry])),fetchedAt:new Date(entry.fetchedAt).toISOString(),expiresAt:new Date(entry.fetchedAt+entryTtl(entry)).toISOString(),references:entry.references}
}
function snapshot(owner:string,topic:NeuralWebTopic,result:NeuralWebResearchSnapshot['result']='idle'):NeuralWebResearchSnapshot {
  const now=Date.now(), consent=neuralWebConsentId(owner)
  // Desligado não lê cache/budget; nenhum fluxo de edição consulta esta função.
  if (!consent)return {enabled:false,dailyRequestLimit:DEFAULT_LIMIT,requestsUsed:0,modelTokensUsed:0,modelTokenLimit:0,cooldownUntil:null,cache:null,result:'idle'}
  const state=readSettings(owner,now)
  const until=throttle()
  return {enabled:true,dailyRequestLimit:state.limit,requestsUsed:state.attempts.length,modelTokensUsed:0,modelTokenLimit:0,cooldownUntil:until>now?new Date(until).toISOString():null,cache:projectEntry(state.cache[topic],consent,now),result}
}
export function readNeuralWebResearch(authenticatedOwner:unknown,input:NeuralWebResearchQuery):NeuralWebResearchSnapshot {
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  if(!validTopic(input.topic))throw new Error('Tema inválido.')
  return snapshot(owner,input.topic)
}
export function setNeuralWebBudget(authenticatedOwner:unknown,input:NeuralWebBudgetInput):void {
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  if(!neuralWebConsentId(owner)||!Number.isInteger(input.dailyRequestLimit)||input.dailyRequestLimit<1||input.dailyRequestLimit>MAX_LIMIT)throw new Error('Limite de pesquisa inválido ou pesquisa desativada.')
  const state=readSettings(owner,Date.now())
  state.limit=input.dailyRequestLimit
  writeValue(keyFor(owner),state)
}

function cleanDisplay(value:string,max:number):string {
  return value.replace(/[\p{Cc}\p{Cf}]/gu,' ').trim().slice(0,max)
}
function backoff(response:Response,now:number):number {
  if(response.status!==429&&response.status!==503)return now+MIN_INTERVAL
  const header=response.headers.get('retry-after')?.trim()??''
  const parsed=/^\d{1,8}$/.test(header)?now+Number(header)*1000:Date.parse(header)
  return Math.min(8.64e15,Math.max(now+60*60_000,Number.isFinite(parsed)?parsed:0))
}

/**
 * A única rota de egress Neural: GET anônimo ao catálogo público Wikimedia, tema fixo.
 * Não confunde quota de chamadas do Atlas com créditos do provedor, não usa credenciais,
 * não despacha MCP/CLI/LLM nem reclassifica search_cinematographic_references (unknown).
 * Adaptador de transporte endurecido para reaproveitar parser/sanitização existentes.
 */
async function researchOnce(topic:NeuralWebTopic,assertCurrent:()=>Promise<void>,onThrottle:(until:number,status:number)=>void):Promise<NeuralWebReference[]> {
  const fetchImpl:FetchLike=async (raw,init)=>{
    const url=new URL(raw)
    const params=url.searchParams
    if(url.origin!==BASE||url.pathname!=='/w/api.php'||url.username||url.password||url.hash||
      params.get('action')!=='query'||params.get('list')!=='search'||params.get('srsearch')!==queries[topic]||
      params.get('srlimit')!=='3'||params.get('format')!=='json'||init?.method!=='GET')throw new Error('Rota externa não autorizada.')
    const expected=new URL('/w/api.php',BASE)
    expected.search=new URLSearchParams({action:'query',list:'search',srsearch:queries[topic],srlimit:'3',utf8:'1',format:'json'}).toString()
    if(url.href!==expected.href)throw new Error('Parâmetros externos não autorizados.')
    // Bound even DNS resolution; the fixed endpoint and HTTPS TLS remain required.
    let timer:ReturnType<typeof setTimeout>|undefined
    const checked=await Promise.race([validateSafeExternalDownloadUrl(url.href),new Promise<never>((_resolve,reject)=>{
      timer=setTimeout(()=>reject(new Error('Consulta DNS excedeu o prazo.')),2500)
    })]).finally(()=>{if(timer)clearTimeout(timer)})
    if(!checked.allowed)throw new Error('Fonte não autorizada.')
    await assertCurrent()
    const signal=AbortSignal.timeout(7500)
    const response=await fetch(url.href,{method:'GET',redirect:'error',credentials:'omit',signal,
      headers:{Accept:'application/json','User-Agent':'AtlasStudioNeural/1.0 (https://github.com/MathiasGFuhr/atlas-studio; public research)'}})
    onThrottle(backoff(response,Date.now()),response.status)
    if(!response.ok){await response.body?.cancel();throw new Error('Fonte indisponível.')}
    const declared=response.headers.get('content-length')
    if((declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_BYTES))||!response.headers.get('content-type')?.toLowerCase().startsWith('application/json')||!response.body) {
      await response.body?.cancel();throw new Error('Resposta fora dos limites.')
    }
    const reader=response.body.getReader()
    const chunks:Uint8Array[]=[];let received=0
    try{
      while(true){
        const part=await reader.read()
        if(part.done)break
        received+=part.value.byteLength
        if(received>MAX_BYTES)throw new Error('Resposta excede limite.')
        chunks.push(part.value)
      }
    }finally{await reader.cancel().catch(()=>undefined);reader.releaseLock()}
    const buffer=Buffer.concat(chunks)
    const payload=JSON.parse(buffer.toString('utf8')) as {query?:{search?:unknown[]}}
    // Só três resultados, e somente o shape/strings esperados. Não deixar o
    // parser genérico converter objetos ou conteúdo enorme em texto.
    const search=z.array(z.object({title:z.string().max(300),snippet:z.string().max(3000),pageid:z.number().int().positive().max(999_999_999_999_999)}).passthrough()).max(3).parse(payload.query?.search)
    return {ok:true,status:response.status,json:async()=>({query:{search}}),text:async()=>{throw new Error('Formato não permitido.')},arrayBuffer:async()=>{throw new Error('Formato não permitido.')}}
  }
  const report=await new CinematographicResearchService({fetchImpl}).searchReferences({query:queries[topic],language:'en',limit:3,source:'wikipedia'})
  if(!report.onlineSourcesQueried||report.attempts[0]?.outcome==='unavailable')throw new Error('Fonte indisponível.')
  const references:NeuralWebReference[]=[]
  for(const ref of report.references){
    if(ref.injectionAttemptDetected||!sourceUrl.safeParse(ref.url).success)continue
    const title=cleanDisplay(ref.title,160),excerpt=cleanDisplay(ref.sanitizedExcerpt,600)
    if(!title||!excerpt)continue
    // Sanitizer existing may not detect instructions in the title. Do not
    // accept any neutralization marker. Neither title nor excerpt is sent to IA.
    if(title.includes('[conteudo-externo-neutralizado]')||excerpt.includes('[conteudo-externo-neutralizado]'))continue
    const suggestions=ref.extractedPrinciples.filter(s=>!s.startsWith('Extrair atmosfera')).slice(0,3)
    references.push(refSchema.parse({id:digest(ref.url),title,url:ref.url,accessedAt:ref.accessedAt,excerpt,suggestions}))
  }
  return references
}
export async function runNeuralWebResearch(authenticatedOwner:unknown,input:NeuralWebResearchRequest):Promise<NeuralWebResearchSnapshot>{
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  const consent=neuralWebConsentId(owner)
  if(!consent||!validTopic(input.topic)||input.confirmPublicSearch!==true)throw new Error('Pesquisa web não autorizada.')
  const assertCurrent=async()=>{
    if(await resolveNeuralOwner()!==owner||neuralWebConsentId(owner)!==consent)throw new Error('Autorização de pesquisa alterada.')
  }
  await assertCurrent()
  const now=Date.now(),state=readSettings(owner,now)
  if(projectEntry(state.cache[input.topic],consent,now))return snapshot(owner,input.topic,'cached')
  if(inFlight||throttle()>now)return snapshot(owner,input.topic,'throttled')
  if(state.attempts.length>=state.limit)return snapshot(owner,input.topic,'throttled')
  inFlight=true
  try{
    state.attempts.push(now)
    writeValue(keyFor(owner),state)
    writeValue(THROTTLE_KEY,now+MIN_INTERVAL)
    let httpStatus=0
    let references:NeuralWebReference[]
    try{
      references=await researchOnce(input.topic,assertCurrent,(until,status)=>{
        httpStatus=status
        writeValue(THROTTLE_KEY,Math.max(throttle(),until))
      })
    }catch{
      await assertCurrent()
      return snapshot(owner,input.topic,httpStatus===429||httpStatus===503?'throttled':'unavailable')
    }
    await assertCurrent()
    // Re-read authoritative budget so changing the limit mid-request is preserved.
    const latest=readSettings(owner,Date.now())
    latest.cache[input.topic]={fetchedAt:Date.now(),references}
    writeValue(keyFor(owner),latest)
    return snapshot(owner,input.topic,references.length?'fetched':'no_results')
  }finally{inFlight=false}
}

/** Only a human-authored, explicitly submitted rule enters the existing candidate
 * library. External title/snippet never becomes a prompt or memory rule. */
export function createNeuralWebCandidate(authenticatedOwner:unknown,input:NeuralWebCandidateInput){
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  const consent=neuralWebConsentId(owner)
  if(!consent||!validTopic(input.topic)||typeof input.rule!=='string'||!input.rule.trim()||input.rule.trim().length>420)throw new Error('Pesquisa desativada ou regra inválida.')
  const cache=snapshot(owner,input.topic).cache
  const source=cache?.receipt===input.receipt?cache.references.find(ref=>ref.id===input.sourceId):undefined
  if(!source)throw new Error('Referência alterada ou expirada. Atualize a pesquisa.')
  return createNeuralMemory(owner,{expectedAccountId:owner,scope:'user',targetId:null,title:NEURAL_WEB_TOPIC_LABELS[input.topic]+' · Wikimedia '+new URL(source.url).searchParams.get('curid'),category:'Pesquisa web',text:input.rule},'web_research',{url:source.url,accessedAt:source.accessedAt})
}
