import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({values:new Map<string,string>(),project:vi.fn(),projects:vi.fn(),channel:vi.fn(),update:vi.fn(),createFolder:vi.fn(),userData:''}))
vi.mock('../../paths',()=>({getUserDataPath:()=>state.userData}))
vi.mock('../../db/database',()=>({
  getDb:()=>({prepare:()=>({get:(k:string)=>state.values.has(k)?{value:state.values.get(k)}:undefined,run:(k:string,v:string)=>state.values.set(k,v)}),persist:()=>{}}),
  requestDatabasePersistSoon:()=>true,
}))
vi.mock('../../repositories/projectRepository',()=>({projectRepository:{get:state.project,list:state.projects,update:state.update}}))
vi.mock('../../repositories/channelRepository',()=>({channelRepository:{get:state.channel}}))
vi.mock('../../repositories/editorRepository',()=>({editorRepository:{}}))
vi.mock('./editorMedia',()=>({importEditorMedia:vi.fn()}))
vi.mock('../storage/projectFolders',()=>({folderExists:(p:string)=>fs.existsSync(p),createProjectFolder:state.createFolder}))
import { editorDeliveryChannel, randomWatermarkForChannel, reserveDeliveryPath, resolveEditorDeliveryFolder, resolveEditorExportFolder, setWatermarkFolderForChannel, watermarkFiles, watermarkFolderForChannel } from './editorDeliveryStorage'
import type { EditorProject } from '../../../shared/editor/types'

let root:string
beforeEach(()=>{
  root=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-delivery-'))
  state.userData=path.join(root,'user-data')
  state.values.clear()
  state.project.mockReset()
  state.projects.mockReset().mockReturnValue([])
  state.channel.mockReset()
  state.channel.mockImplementation((id:string)=>({id}))
  state.update.mockReset()
  state.createFolder.mockReset().mockImplementation(({name}:{name:string})=>{
    const folder=path.join(root,name)
    fs.mkdirSync(folder,{recursive:true})
    return folder
  })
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
  it('cria Exportação de cada projeto vinculado, preserva Shorts e não usa pasta de outro cantor',()=>{
    const a=path.join(root,'Projeto A'),b=path.join(root,'Projeto B')
    state.project.mockImplementation((id:string)=>id==='ma'?{id,channelId:'a',projectFolderPath:a}:{id,channelId:'b',projectFolderPath:b})
    const editorA={id:'ea',channelId:'a',musicProjectId:'ma',lastExportPath:path.join(b,'antigo.mp4')} as EditorProject
    const editorB={id:'eb',channelId:'b',musicProjectId:'mb'} as EditorProject
    const targetA=path.join(a,'Exportação')
    expect(resolveEditorExportFolder(editorA)).toBe(targetA)
    expect(fs.statSync(targetA).isDirectory()).toBe(true)
    expect(resolveEditorExportFolder(editorA)).toBe(targetA)
    expect(resolveEditorExportFolder(editorB)).toBe(path.join(b,'Exportação'))
    expect(resolveEditorDeliveryFolder(editorA)).toBe(a)
    expect(()=>resolveEditorExportFolder({...editorA,channelId:'b'})).toThrow(/diferente/)
  })
  it('cria e vincula uma pasta própria antes de criar Exportação quando a música não tem pasta',()=>{
    state.project.mockReturnValue({id:'m',channelId:'a',name:'Nova música',projectFolderPath:null})
    const target=resolveEditorExportFolder({id:'e',channelId:'a',musicProjectId:'m'} as EditorProject)
    expect(target).toBe(path.join(root,'Nova música','Exportação'))
    expect(state.update).toHaveBeenCalledWith('m',{projectFolderPath:path.join(root,'Nova música')})
    expect(fs.statSync(target).isDirectory()).toBe(true)
  })
  it.each(['state.json','history/revision-1-x.json'])('montagem do Atlas Preview exporta na pasta da música de origem (%s)',file=>{
    const song=path.join(root,'Minha Música'),old=path.join(root,'Atlas Preview · Minha Música')
    fs.mkdirSync(old)
    const preview=path.join(state.userData,'atlas-preview','p1')
    fs.mkdirSync(path.dirname(path.join(preview,'video-production',file)),{recursive:true})
    fs.writeFileSync(path.join(preview,'plan.json'),JSON.stringify({sourceProjectId:'m'}))
    fs.writeFileSync(path.join(preview,'video-production',file),JSON.stringify({editorProjectId:'e'}))
    // Já exportou antes na pasta separada: a música de origem vence.
    state.values.set('editor_delivery_folder:v1:e',old)
    state.project.mockReturnValue({id:'m',name:'Minha Música',channelId:'a',projectFolderPath:song})
    const project={id:'e',name:'Renomeado',channelId:'a',musicProjectId:null} as EditorProject
    expect(resolveEditorExportFolder(project)).toBe(path.join(song,'Exportação'))
    expect(state.createFolder).not.toHaveBeenCalled()
    expect(state.values.get('editor_delivery_folder:v1:e')).toBe(song)
    // Outra montagem avulsa e música de outro cantor não herdam a pasta.
    expect(resolveEditorDeliveryFolder({...project,id:'outro',name:'Avulso'})).toBe(path.join(root,'Avulso'))
    state.values.clear()
    expect(resolveEditorDeliveryFolder({...project,channelId:'b'})).not.toBe(song)
  })
  it('não aninha Exportação para montagem legada cujo último vídeo já está na subpasta',()=>{
    const folder=path.join(root,'Projeto','Exportação')
    fs.mkdirSync(folder,{recursive:true})
    const project={id:'legacy',name:'Avulso',channelId:null,musicProjectId:null,lastExportPath:path.join(folder,'antigo.mp4')} as EditorProject
    expect(resolveEditorExportFolder(project)).toBe(folder)
    expect(resolveEditorExportFolder(project)).toBe(folder)
    expect(resolveEditorDeliveryFolder(project)).toBe(path.dirname(folder))
    expect(fs.existsSync(path.join(folder,'Exportação'))).toBe(false)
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
