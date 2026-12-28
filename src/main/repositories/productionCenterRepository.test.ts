import { beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { getDb, initDatabase } from '../db/database'
import { getUserDataPath } from '../paths'
import { projectRepository } from './projectRepository'
import { channelRepository } from './channelRepository'
import { editorRepository } from './editorRepository'
import { chatRepository } from './chatRepository'
import { productionCenterRepository as center, readProductionFlowLink, assertProductionFlowCanCreate } from './productionCenterRepository'
// In Vitest the Electron executable is not running. Keep the filesystem and
// SQLite real, mock just the native image decoder and preview conversion.
vi.mock('electron', async (importOriginal) => {
  const actual = await importOriginal<typeof import('electron')>()
  return { ...actual, app: undefined, nativeImage: {
    createFromBuffer: (buffer: Buffer) => ({
      isEmpty: () => buffer.toString().startsWith('invalid'),
      getSize: () => ({width:1280,height:720}),
      resize: () => ({toJPEG: () => Buffer.from('jpeg preview')})
    })
  }}
})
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
  it('mostra no projeto a montagem do Atlas Preview e a do mesmo nome, sem gravar vínculo nem misturar cantores',()=>{
    const singer=channelRepository.create({name:'Cantor das montagens',channelType:'music'}),other=channelRepository.create({name:'Outro cantor',channelType:'music'})
    const music=projectRepository.create({name:'Joelhos',workspace:'music',projectType:'music',channelId:singer.id})
    const neighbour=projectRepository.create({name:'Vizinha',workspace:'music',projectType:'music',channelId:singer.id})
    const montage=editorRepository.createProject({name:'Atlas Preview · Joelhos · 54b3886d R32 V1',aspect:'16:9',channelId:singer.id})
    const older=editorRepository.createProject({name:'Montagem antiga',aspect:'16:9',channelId:singer.id})
    const foreign=editorRepository.createProject({name:'De outro cantor',aspect:'16:9',channelId:other.id})
    const named=editorRepository.createProject({name:' joelhos ',aspect:'16:9',channelId:singer.id})
    const namedForeign=editorRepository.createProject({name:'Joelhos',aspect:'16:9',channelId:other.id})
    const production=path.join(getUserDataPath(),'atlas-preview','previa-joelhos','video-production')
    fs.mkdirSync(path.join(production,'history'),{recursive:true})
    fs.writeFileSync(path.join(production,'..','plan.json'),JSON.stringify({sourceProjectId:music.id}))
    fs.writeFileSync(path.join(production,'state.json'),JSON.stringify({editorProjectId:montage.id}))
    fs.writeFileSync(path.join(production,'history','1.json'),JSON.stringify({editorProjectId:older.id}))
    fs.writeFileSync(path.join(production,'history','2.json'),JSON.stringify({editorProjectId:foreign.id}))
    fs.writeFileSync(path.join(production,'history','3.json'),JSON.stringify({editorProjectId:'apagado'}))
    const ids=center.snapshot(music.id).editors.map(e=>e.id)
    expect(ids.sort()).toEqual([montage.id,older.id,named.id].sort())
    expect(ids).not.toContain(namedForeign.id)
    expect(center.snapshot(neighbour.id).editors).toEqual([])
    expect(center.mutate(music.id,{kind:'choose_editor',editorProjectId:montage.id}).data.editorProjectId).toBe(montage.id)
    expect(()=>center.mutate(neighbour.id,{kind:'choose_editor',editorProjectId:montage.id})).toThrow()
    expect(editorRepository.getProject(montage.id)?.musicProjectId).toBeNull()
    // Dois projetos com o mesmo nome: não dá para saber de qual é a montagem.
    projectRepository.create({name:'Joelhos',workspace:'music',projectType:'music',channelId:singer.id})
    expect(center.snapshot(music.id).editors.map(e=>e.id)).not.toContain(named.id)
  })
  it('lista somente conversas internas vinculadas à música',()=>{
    const a=create('Conversa A'), b=create('Conversa B')
    const conv=chatRepository.createConversation({title:'Direção',projectId:a.id,useProjectContext:true})
    expect(center.snapshot(a.id).conversations.map(c=>c.id)).toContain(conv.id)
    expect(center.snapshot(b.id).conversations.map(c=>c.id)).not.toContain(conv.id)
  })
  it('importa thumb e somvibe da raiz, preserva originais, seleção e rascunho',async()=>{
    const folder=fs.mkdtempSync(path.join(process.env.ATLAS_WORKSPACE_ROOT!,'auto-art-'))
    const otherFolder=fs.mkdtempSync(path.join(process.env.ATLAS_WORKSPACE_ROOT!,'other-art-'))
    const a=projectRepository.create({name:'Artes automáticas',workspace:'music',projectType:'music',projectFolderPath:folder})
    const b=projectRepository.create({name:'Outra produção',workspace:'music',projectType:'music',projectFolderPath:otherFolder})
    const manual=path.join(folder,'manual.png')
    fs.writeFileSync(manual,'user-selected image')
    await center.importArtworks(a.id,'thumbnail',[manual])
    const manualId=center.snapshot(a.id).data.primaryThumbnailId
    center.mutate(a.id,{kind:'save_publication',publication:{title:'Rascunho',description:'Preservar',tags:'',notes:''}})
    fs.writeFileSync(path.join(folder,'THUMB.PNG'),'thumbnail contents')
    fs.writeFileSync(path.join(folder,'somvibe.WebP'),'cover contents')
    fs.writeFileSync(path.join(folder,'thumb.jpg'),'invalid image')
    fs.writeFileSync(path.join(folder,'thumb-2.jpg'),'unrelated file')
    fs.writeFileSync(path.join(otherFolder,'thumb.png'),'another production')
    fs.mkdirSync(path.join(folder,'sub'))
    fs.writeFileSync(path.join(folder,'sub','thumb.png'),'not root')
    let snap=await center.syncNamedArtworks(a.id)
    expect(snap.data.artworks.map(v=>v.name).sort()).toEqual(['THUMB.PNG','manual.png','somvibe.WebP'])
    expect(snap.data.primaryThumbnailId).toBe(manualId)
    expect(snap.data.primaryCoverId).toBe(snap.data.artworks.find(v=>v.kind==='cover')?.id)
    expect(snap.data.publication.title).toBe('Rascunho')
    expect(snap.data.artworks.every(v=>v.exists&&fs.existsSync(v.previewPath))).toBe(true)
    expect(fs.readFileSync(path.join(folder,'THUMB.PNG'),'utf8')).toBe('thumbnail contents')
    expect(center.snapshot(b.id).data.artworks).toHaveLength(0)
    const [one,two]=await Promise.all([center.syncNamedArtworks(a.id),center.syncNamedArtworks(a.id)])
    expect(one.data.artworks).toHaveLength(3)
    expect(two.data.artworks).toHaveLength(3)
    const cover=one.data.artworks.find(v=>v.kind==='cover')!
    center.mutate(a.id,{kind:'remove_artwork',id:cover.id})
    expect((await center.syncNamedArtworks(a.id)).data.artworks).toHaveLength(2)
    expect(fs.existsSync(path.join(folder,'somvibe.WebP'))).toBe(true)
    fs.writeFileSync(path.join(folder,'somvibe.WebP'),'updated cover contents')
    snap=await center.syncNamedArtworks(a.id)
    expect(snap.data.artworks).toHaveLength(3)
    expect(snap.data.primaryCoverId).not.toBe(cover.id)
    expect((await center.syncNamedArtworks(b.id)).data.artworks.map(v=>v.name)).toEqual(['thumb.png'])
  })
  it('salva a thumb e a capa escolhidas na pasta da música, troca a própria cópia e preserva arquivos do usuário',async()=>{
    const folder=fs.mkdtempSync(path.join(process.env.ATLAS_WORKSPACE_ROOT!,'chosen-')), source=fs.mkdtempSync(path.join(process.env.ATLAS_WORKSPACE_ROOT!,'chosen-src-'))
    const p=projectRepository.create({name:'Estrada: Emaús',workspace:'music',projectType:'music',projectFolderPath:folder})
    const files=['um.png','dois.jpg'].map(n=>{const f=path.join(source,n);fs.writeFileSync(f,'image '+n);return f})
    const root=()=>fs.readdirSync(folder,{withFileTypes:true}).filter(e=>e.isFile()).map(e=>e.name).sort()
    const text=(n:string)=>fs.readFileSync(path.join(folder,n),'utf8')
    fs.writeFileSync(path.join(folder,'Estrada Emaús - capa.png'),'do usuário')
    let snap=await center.importArtworks(p.id,'cover',files)
    expect(root()).toEqual(['Estrada Emaús - capa (2).png','Estrada Emaús - capa.png'])
    expect(snap.data.folderChoices?.cover).toMatchObject({artworkId:snap.data.primaryCoverId})
    const second=snap.data.artworks.find(a=>a.name==='dois.jpg')!
    snap=center.mutate(p.id,{kind:'select_artwork',id:second.id})
    expect(root()).toEqual(['Estrada Emaús - capa.jpg','Estrada Emaús - capa.png'])
    expect(text('Estrada Emaús - capa.jpg')).toBe('image dois.jpg')
    expect(text('Estrada Emaús - capa.png')).toBe('do usuário')
    expect(snap.data.artworks.every(a=>a.exists)).toBe(true)
    // Cópia editada pelo usuário deixa de ser do Atlas e não é apagada nem substituída.
    fs.writeFileSync(path.join(folder,'Estrada Emaús - capa.jpg'),'editada')
    center.mutate(p.id,{kind:'select_artwork',id:snap.data.artworks.find(a=>a.name==='um.png')!.id})
    expect(text('Estrada Emaús - capa.jpg')).toBe('editada')
    // Thumb que já está na pasta não é duplicada.
    fs.writeFileSync(path.join(folder,'thumb.png'),'thumb da pasta')
    snap=await center.syncNamedArtworks(p.id)
    expect(root().filter(n=>n.includes('thumb'))).toEqual(['thumb.png'])
    expect(path.basename(snap.data.folderChoices!.thumbnail!.filePath)).toBe('thumb.png')
  })
  it('sem pasta acessível, a escolha vale e nada é marcado como salvo',async()=>{
    const p=create('Sem pasta para artes'), file=path.join(fs.mkdtempSync(path.join(process.env.ATLAS_WORKSPACE_ROOT!,'no-folder-')),'capa.png')
    fs.writeFileSync(file,'cover without folder')
    const snap=await center.importArtworks(p.id,'cover',[file])
    expect(snap.data.primaryCoverId).toBeTruthy()
    expect(snap.data.folderChoices?.cover).toBeUndefined()
  })
  it('avisa quando a mesma capa já é usada em outra música, sem acusar thumbs nem a própria música',async()=>{
    const [a,b]=[create('Capa original'),create('Capa repetida')], file=path.join(fs.mkdtempSync(path.join(process.env.ATLAS_WORKSPACE_ROOT!,'reused-')),'capa.png')
    fs.writeFileSync(file,'same cover')
    expect((await center.importArtworks(a.id,'cover',[file])).data.artworks[0]!.reusedIn).toBeUndefined()
    expect((await center.importArtworks(b.id,'cover',[file])).data.artworks[0]!.reusedIn).toBe('Capa original')
    expect((await center.importArtworks(b.id,'thumbnail',[file])).data.artworks.find(v=>v.kind==='thumbnail')!.reusedIn).toBeUndefined()
  })
  it('não exige pasta vinculada ou disponível, e importa os arquivos que chegam depois',async()=>{
    const a=create('Sem pasta para as artes')
    expect((await center.syncNamedArtworks(a.id)).data.artworks).toHaveLength(0)
    const folder=fs.mkdtempSync(path.join(process.env.ATLAS_WORKSPACE_ROOT!,'later-art-'))
    projectRepository.update(a.id,{projectFolderPath:folder})
    expect((await center.syncNamedArtworks(a.id)).data.artworks).toHaveLength(0)
    fs.writeFileSync(path.join(folder,'thumb.jpeg'),'late thumbnail')
    const data=(await center.syncNamedArtworks(a.id)).data
    expect(data.artworks).toHaveLength(1)
    expect(data.primaryThumbnailId).toBe(data.artworks[0]?.id)
    projectRepository.update(a.id,{projectFolderPath:path.join(folder,'not-present')})
    expect((await center.syncNamedArtworks(a.id)).data.artworks).toHaveLength(1)
  })
  it('aplica thumb recém-chegada automaticamente no vídeo do calendário sem sobrescrever thumb já existente',async()=>{
    const channel=channelRepository.create({
      name:'Cantora Auto Thumb', description:'', avatarPath:'', nicheId:null, youtubeUrl:'',
      color:'#ff5a36', channelType:'music', active:true, folderPath:null,
    })
    const folder=fs.mkdtempSync(path.join(process.env.ATLAS_WORKSPACE_ROOT!,'cal-thumb-'))
    const project=projectRepository.create({
      name:'Reason for My Song', workspace:'music', projectType:'music',
      channelId:channel.id, projectFolderPath:folder,
    })
    // Agendamento criado antes da thumb existir (ex.: direto no Editor).
    const scheduled=channelRepository.createVideo({
      channelId:channel.id, projectId:project.id, projectFolderPath:folder,
      title:'Reason for My Song (Official Video)', description:'Descrição inicial',
      thumbnailPath:'', scheduledDate:'2026-12-28', status:'agendando', publicationKind:'video',
    })
    expect(channelRepository.getVideo(scheduled.id)?.thumbnailPath).toBe('')

    // Mais tarde o criador salva thumb.png na pasta do projeto.
    fs.writeFileSync(path.join(folder,'thumb.png'),'late-thumbnail-bytes')
    const snap=await center.syncNamedArtworks(project.id)
    expect(snap.data.primaryThumbnailId).toBeTruthy()
    const updated=channelRepository.getVideo(scheduled.id)
    expect(updated?.thumbnailPath).toBeTruthy()
    expect(fs.existsSync(updated!.thumbnailPath)).toBe(true)

    // Uma segunda thumb manual/nova na pasta não sobrescreve a thumb já válida do calendário.
    const existingThumbPath=updated!.thumbnailPath
    const existingBytes=fs.readFileSync(existingThumbPath,'utf8')
    fs.writeFileSync(path.join(folder,'thumb.jpg'),'another-thumbnail-bytes')
    await center.syncNamedArtworks(project.id)
    expect(channelRepository.getVideo(scheduled.id)?.thumbnailPath).toBe(existingThumbPath)
    expect(fs.readFileSync(existingThumbPath,'utf8')).toBe(existingBytes)
  })
  it('sincroniza título e descrição vindos do calendário preservando tags e notas do rascunho',()=>{
    const p=create('Sincronia Calendário')
    center.mutate(p.id,{kind:'save_publication',publication:{
      title:'Título inicial', description:'Descrição inicial', tags:'worship, gospel', notes:'Nota interna',
    }})
    expect(center.syncPublicationTextFromCalendarVideo(p.id,{
      title:'Título ignorado se preenchido', description:'Desc ignorada', onlyIfEmpty:true,
    })).toBe(false)
    expect(center.snapshot(p.id).data.publication.title).toBe('Título inicial')

    expect(center.syncPublicationTextFromCalendarVideo(p.id,{
      title:'Título atualizado no calendário', description:'Nova descrição',
    })).toBe(true)
    const pub=center.snapshot(p.id).data.publication
    expect(pub.title).toBe('Título atualizado no calendário')
    expect(pub.description).toBe('Nova descrição')
    expect(pub.tags).toBe('worship, gospel')
    expect(pub.notes).toBe('Nota interna')
  })
})
