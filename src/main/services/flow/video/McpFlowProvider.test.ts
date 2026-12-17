import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it, expect } from 'vitest'
import { McpFlowProvider } from './McpFlowProvider'
import { DEFAULT_VIDEO_GENERATION_SETTINGS } from '../../../../shared/flowVideo'
import type { FlowImageSubmitRequest } from './FlowProvider'

const tmpDirs: string[] = []
const providers: McpFlowProvider[] = []

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-mcp-session-'))
  tmpDirs.push(dir)
  const file = path.join(dir, 'server.mjs')
  const log = path.join(dir, 'calls.jsonl')
  fs.writeFileSync(file, `
import fs from 'node:fs'
import readline from 'node:readline'
const log = ${JSON.stringify(log)}
let initialized = false
const record = (entry) => fs.appendFileSync(log, JSON.stringify(entry) + '\\n')
record({method:'start', pid:process.pid})
const send = (id,result) => process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n')
readline.createInterface({input:process.stdin}).on('line',(line)=>{
  const q=JSON.parse(line)
  record({method:q.method,name:q.params?.name})
  if(q.method==='initialize') return send(q.id,{protocolVersion:'2025-03-26'})
  if(q.method==='notifications/initialized') { initialized=true; return }
  if(!initialized) {
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,error:{code:-32600,message:'not initialized'}})+'\\n'); return
  }
  if(q.method==='tools/list') return send(q.id,{tools:[{name:'flow_capabilities'},{name:'flow_submit_image'},{name:'flow_submit_video'},{name:'flow_get_job'}]})
  if(q.method==='tools/call') {
    const a=q.params.arguments
    const respond=(data)=>send(q.id,{structuredContent:data})
    if(q.params.name==='flow_capabilities') return respond({connected:true,authenticated:true,image:{supported:true,models:[]},directVideo:{supported:true},imageToVideo:{supported:true}})
    if(q.params.name==='flow_submit_image' || q.params.name==='flow_submit_video') {
      if(a.prompt==='interrupt') return process.exit(0)
      if(a.prompt==='noid') return respond({})
      return respond({externalJobId:a.idempotencyKey,resolvedFlowProjectId:a.flowProjectId})
    }
    if(q.params.name==='flow_get_job') return setTimeout(()=>respond({status:'completed',flowProjectId:'project-a',assets:[{id:a.externalJobId,uri:'/local/image.png',mimeType:'image/png'}]}),a.externalJobId==='first'?30:0)
  }
})
`)
  const config = { mcpCommand: process.execPath, mcpArgs: [file], localHttpUrl: '', timeoutMs: 2000 }
  const p = new McpFlowProvider(() => config)
  providers.push(p)
  const entries = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((s) => JSON.parse(s))
  return { p, config, entries }
}

afterEach(() => {
  for (const p of providers.splice(0)) p.close()
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const req: FlowImageSubmitRequest = {
  idempotencyKey: 'first', projectId: 'atlas-a', batchId: 'batch-a', sceneId: 'scene-a', sceneNumber: 1,
  prompt: 'test', variants: 1, references: [], settings: DEFAULT_VIDEO_GENERATION_SETTINGS,
  flowProjectId: 'project-a', maxCreditsPerJob: 0,
}

describe('Flow MCP persistente', () => {
  it('inicializa uma única vez, deduplica descoberta e correlaciona respostas concorrentes', async () => {
    const { p, entries } = fixture()
    const caps = await Promise.all(Array.from({length: 12}, () => p.capabilities()))
    expect(caps.every(c => c.authenticated)).toBe(true)
    expect(await p.submitImage(req)).toMatchObject({ externalJobId: 'first', resolvedFlowProjectId: 'project-a' })
    const results = await Promise.all([p.getJob('first'), p.getJob('second')])
    expect(results.map(j => j.assets?.[0]?.id)).toEqual(['first', 'second'])
    expect(entries().filter(e => e.method === 'start')).toHaveLength(1)
    expect(entries().filter(e => e.method === 'initialize')).toHaveLength(1)
    expect(entries().filter(e => e.method === 'tools/list')).toHaveLength(1)
    expect(entries().filter(e => e.name === 'flow_capabilities')).toHaveLength(1)
    const before = performance.now()
    for (let i = 0; i < 100; i++) await p.capabilities()
    const elapsed = performance.now() - before
    console.log('Flow MCP: 100 consultas quentes (ms)', elapsed.toFixed(2))
    expect(elapsed).toBeLessThan(100)
    expect(entries().filter(e => e.name === 'flow_capabilities')).toHaveLength(1)
  })
  it('não reenvia uma geração interrompida e reconecta apenas na próxima consulta', async () => {
    const { p, entries } = fixture()
    await expect(p.submitImage({...req, prompt:'interrupt'})).rejects.toThrow('UNCERTAIN_SUBMIT')
    expect((await p.getJob('first')).status).toBe('completed')
    expect(entries().filter(e => e.method === 'start')).toHaveLength(2)
    expect(entries().filter(e => e.name === 'flow_submit_image')).toHaveLength(1)
  })
  it('não aceita recibo sem ID e não reenvia', async () => {
    const { p, entries } = fixture()
    await expect(p.submitImage({...req, prompt:'noid'})).rejects.toThrow('UNCERTAIN_SUBMIT')
    expect(entries().filter(e => e.name === 'flow_submit_image')).toHaveLength(1)
  })
})
