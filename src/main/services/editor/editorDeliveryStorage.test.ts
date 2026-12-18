import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({values:new Map<string,string>(),project:vi.fn(),projects:vi.fn(),channel:vi.fn(),update:vi.fn()}))
vi.mock('../../db/database',()=>({
  getDb:()=>({prepare:()=>({get:(k:string)=>state.values.has(k)?{value:state.values.get(k)}:undefined,run:(k:string,v:string)=>state.values.set(k,v)}),persist:()=>{}}),
  requestDatabasePersistSoon:()=>true,
}))
vi.mock('../../repositories/projectRepository',()=>({projectRepository:{get:state.project,list:state.projects,update:state.update}}))
vi.mock('../../repositories/channelRepository',()=>({channelRepository:{get:state.channel}}))
vi.mock('../../repositories/editorRepository',()=>({editorRepository:{}}))
vi.mock('./editorMedia',()=>({importEditorMedia:vi.fn()}))
vi.mock('../storage/projectFolders',()=>({folderExists:(p:string)=>fs.existsSync(p),createProjectFolder:vi.fn()}))
import { editorDeliveryChannel, randomWatermarkForChannel, reserveDeliveryPath, resolveEditorDeliveryFolder, setWatermarkFolderForChannel, watermarkFiles, watermarkFolderForChannel } from './editorDeliveryStorage'
import type { EditorProject } from '../../../shared/editor/types'

let root:string
beforeEach(()=>{
  root=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-delivery-'))
  state.values.clear()
  state.project.mockReset()
  state.projects.mockReset().mockReturnValue([])
  state.channel.mockReset()
  state.channel.mockImplementation((id:string)=>({id}))
})
afterEach(()=>fs.rmSync(root,{recursive:true,force:true}))
describe('Entrega do Editor',()=>{
  it('salva uma pasta por cantor e sorteia só imagens da pasta correta',()=>{
    const a=path.join(root,'A'),b=path.join(root,'B')
    fs.mkdirSync(a);fs.mkdirSync(b)
    fs.writeFileSync(path.join(a,'1.png'),'test')
    fs.writeFileSync(path.join(a,'2.webp'),'test')
    fs.writeFileSync(path.join(a,'not-image.mp4'),'test')
    fs.mkdirSync(path.join(a,'folder.png'))
    fs.writeFileSync(path.join(b,'other.jpg'),'test')
    expect(watermarkFiles(a)).toHaveLength(2)
    expect(setWatermarkFolderForChannel('a',a)).toEqual({folderPath:a,count:2})
    setWatermarkFolderForChannel('b',b)
    expect(randomWatermarkForChannel('a',path.join(a,'1.png'))).toBe(path.join(a,'2.webp'))
    expect(randomWatermarkForChannel('b')).toBe(path.join(b,'other.jpg'))
    expect(watermarkFolderForChannel('c')).toEqual({folderPath:null,count:0})
    expect(randomWatermarkForChannel(null)).toBeNull()
  })
  it('não usa marca de outro cantor e respeita a pasta vinculada à música',()=>{
    const folder=path.join(root,'project')
    const project={id:'e',channelId:'a',musicProjectId:'m'} as EditorProject
    state.project.mockReturnValue({id:'m',channelId:'a',projectFolderPath:folder})
    expect(editorDeliveryChannel(project)).toBe('a')
    expect(resolveEditorDeliveryFolder(project)).toBe(folder)
    expect(fs.existsSync(folder)).toBe(true)
    expect(()=>editorDeliveryChannel({...project,channelId:'b'})).toThrow(/diferente/)
  })
  it('reaproveita somente uma pasta legada com nome exato do mesmo cantor',()=>{
    const same=path.join(root,'same'),other=path.join(root,'other')
    state.projects.mockReturnValue([{name:'Song',channelId:'b',projectFolderPath:other},{name:'Song',channelId:'a',projectFolderPath:same}])
    expect(resolveEditorDeliveryFolder({id:'legacy',name:'Song',channelId:'a',musicProjectId:null} as EditorProject)).toBe(same)
    expect(fs.existsSync(other)).toBe(false)
  })
  it('não sobrescreve um arquivo exportado ou reservado em paralelo',()=>{
    fs.writeFileSync(path.join(root,'song.mp4'),'original')
    const a=reserveDeliveryPath(root,'song.mp4'),b=reserveDeliveryPath(root,'song.mp4')
    try{
      expect(a.filePath).toBe(path.join(root,'song - v2.mp4'))
      expect(b.filePath).toBe(path.join(root,'song - v3.mp4'))
      expect(fs.readFileSync(path.join(root,'song.mp4'),'utf8')).toBe('original')
    }finally{a.release();b.release()}
  })
})
