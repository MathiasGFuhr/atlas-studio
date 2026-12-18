import { beforeAll, describe, expect, it } from 'vitest'
import { getDb, initDatabase } from '../db/database'
import { projectRepository } from './projectRepository'
import { editorRepository } from './editorRepository'
import { chatRepository } from './chatRepository'
import { productionCenterRepository as center, readProductionFlowLink, assertProductionFlowCanCreate } from './productionCenterRepository'
beforeAll(async()=>{ await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!) })
function create(name:string,workspace:'music'|'flow'='music') {
  return projectRepository.create({name,workspace,projectType:'music'})
}
describe('Central de produção — SQLite isolado',()=>{
  it('mantém links de conversas e rascunhos isolados entre músicas',()=>{
    const a=create('Música A'), b=create('Música B')
    const initial=center.snapshot(a.id)
    expect(initial.flow).toBeNull()
    center.mutate(a.id,{kind:'add_conversation',name:'Direção',url:'https://chatgpt.com/c/abc',provider:''})
    center.mutate(a.id,{kind:'save_publication',publication:{title:'A',description:'Descrição A',tags:'gospel',notes:''}})
    expect(center.snapshot(a.id).data.conversationLinks[0]?.provider).toBe('ChatGPT')
    expect(center.snapshot(a.id).data.publication.title).toBe('A')
    expect(center.snapshot(b.id).data.conversationLinks).toHaveLength(0)
    expect(center.snapshot(b.id).data.publication.title).toBe('')
    expect(()=>center.mutate(a.id,{kind:'add_conversation',name:'Outra',url:'https://chatgpt.com/c/abc',provider:''})).toThrow()
    expect(()=>center.snapshot('missing')).toThrow()
  })
  it('usa o mesmo Flow do Editor e impede vínculo cruzado',()=>{
    const a=create('Clipe A'),b=create('Clipe B'), flow=create('Flow A','flow'), other=create('Flow B','flow')
    const ed=editorRepository.createProject({name:'Montagem A',aspect:'16:9',musicProjectId:a.id})
    getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('editor_atlas_flow_v1:link:'+ed.id,JSON.stringify(flow.id))
    expect(readProductionFlowLink(a.id)).toBe(flow.id)
    expect(center.snapshot(a.id).flow?.id).toBe(flow.id)
    expect(center.snapshot(a.id).editors.map(e=>e.id)).toContain(ed.id)
    expect(()=>center.mutate(b.id,{kind:'link_flow',flowProjectId:flow.id})).toThrow()
    expect(()=>center.mutate(a.id,{kind:'link_flow',flowProjectId:other.id})).toThrow()
    expect(()=>center.mutate(b.id,{kind:'choose_editor',editorProjectId:ed.id})).toThrow()
    expect(()=>assertProductionFlowCanCreate(a.id)).toThrow()
    center.mutate(b.id,{kind:'link_flow',flowProjectId:other.id})
    expect(readProductionFlowLink(b.id)).toBe(other.id)
  })
  it('lista somente conversas internas vinculadas à música',()=>{
    const a=create('Conversa A'), b=create('Conversa B')
    const conv=chatRepository.createConversation({title:'Direção',projectId:a.id,useProjectContext:true})
    expect(center.snapshot(a.id).conversations.map(c=>c.id)).toContain(conv.id)
    expect(center.snapshot(b.id).conversations.map(c=>c.id)).not.toContain(conv.id)
  })
})
