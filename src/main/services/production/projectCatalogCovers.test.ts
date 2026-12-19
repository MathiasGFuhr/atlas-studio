import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getDb, initDatabase } from '../../db/database'
import { projectRepository } from '../../repositories/projectRepository'
import { productionCenterRepository } from '../../repositories/productionCenterRepository'
import { flowStudioRepository } from '../../repositories/flowStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { emptyProductionCenter } from '../../../shared/productionCenter'
import { getProjectCatalogCovers } from './projectCatalogCovers'

let root: string
beforeAll(async () => {
  await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!)
  root = fs.mkdtempSync(path.join(os.tmpdir(),'atlas-project-covers-'))
})
afterAll(()=>{ if(root) fs.rmSync(root,{recursive:true,force:true}) })
function folder(name:string) { const dir=path.join(root,name);fs.mkdirSync(dir,{recursive:true});return dir }
function image(dir:string,name:string) { const p=path.join(dir,name);fs.writeFileSync(p,'fixture-preview');return p }
function create(name:string,dir:string|null=null,workspace:'music'|'flow'='music') {
  return projectRepository.create({name,projectType:'music',projectFolderPath:dir,workspace})
}
const preview = async (filePath:string) => path.basename(filePath).includes('broken') ? null : 'preview:'+path.basename(filePath)
const cover = async (id:string) => (await getProjectCatalogCovers([id],preview))[id]

describe('Capas do catálogo — seleção exclusivamente por projeto',()=>{
  it('prefere cenário, depois figurino; troca pela thumbnail da própria pasta, sem tocar nos arquivos',async()=>{
    const dir=folder('music-a'), project=create('A',dir)
    const refs=path.join(dir,'Refs');fs.mkdirSync(refs)
    image(refs,'[figurino].png')
    const scenario=image(dir,'cenário.jpg')
    image(dir,'1.png')
    expect(await cover(project.id)).toEqual({kind:'scenario',url:'preview:cenário.jpg'})
    fs.unlinkSync(scenario)
    expect(await cover(project.id)).toEqual({kind:'outfit',url:'preview:[figurino].png'})
    image(dir,'thumbnail-final.png')
    expect(await cover(project.id)).toEqual({kind:'thumbnail',url:'preview:thumbnail-final.png'})
    expect(fs.readFileSync(path.join(dir,'thumbnail-final.png'),'utf8')).toBe('fixture-preview')
  })
  it('prioriza a arte principal selecionada e depois a publicação oficial',async()=>{
    const dir=folder('music-b'), p=create('B',dir)
    const thumb=image(dir,'thumb.png'), design=image(dir,'arte.jpg'), tiny=image(dir,'arte-preview.jpg')
    const data=emptyProductionCenter()
    data.primaryThumbnailId='chosen'
    data.artworks=[{id:'chosen',kind:'thumbnail',name:'Arte',filePath:design,previewPath:tiny,width:1920,height:1080,bytes:10,sha256:'test',createdAt:new Date().toISOString()}]
    getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('production_center:v1:'+p.id,JSON.stringify(data))
    expect(await cover(p.id)).toEqual({kind:'thumbnail',url:'preview:arte-preview.jpg'})
    const channel=channelRepository.create({name:'Artista da publicação',description:'',avatarPath:'',nicheId:null,youtubeUrl:'',color:'#ff5a36',channelType:'music',active:true,folderPath:null})
    const final=image(dir,'thumb-publicacao.jpg')
    const publication=channelRepository.createVideo({channelId:channel.id,title:'Publicação final',scheduledDate:'2026-12-20',status:'agendando',projectId:p.id,thumbnailPath:final})
    expect(await cover(p.id)).toEqual({kind:'thumbnail',url:'preview:thumb-publicacao.jpg'})
    fs.unlinkSync(final)
    expect(await cover(p.id)).toEqual({kind:'thumbnail',url:'preview:arte-preview.jpg'})
    fs.unlinkSync(design)
    expect(await cover(p.id)).toEqual({kind:'thumbnail',url:'preview:thumb.png'})
    expect(channelRepository.getVideo(publication.id)?.thumbnailPath).toBe(final)
    expect(fs.existsSync(thumb)).toBe(true)
  })
  it('puxa apenas as tags do Flow vinculado e não de um projeto de mesmo nome',async()=>{
    const a=create('Mesmo nome',folder('music-c')), b=create('Mesmo nome',folder('music-d'))
    const flowA=create('Mesmo nome',null,'flow'), flowB=create('Mesmo nome',null,'flow')
    const registered=image(folder('registered'),'set-a.png'), other=image(folder('registered-b'),'set-b.png')
    flowStudioRepository.upsertTag({projectId:flowA.id,name:'cenario',imagePaths:[registered]})
    flowStudioRepository.upsertTag({projectId:flowB.id,name:'cenario',imagePaths:[other]})
    productionCenterRepository.mutate(a.id,{kind:'link_flow',flowProjectId:flowA.id})
    productionCenterRepository.mutate(b.id,{kind:'link_flow',flowProjectId:flowB.id})
    expect(await getProjectCatalogCovers([a.id,b.id,flowA.id,'unknown'],preview)).toEqual({
      [a.id]:{kind:'scenario',url:'preview:set-a.png'},[b.id]:{kind:'scenario',url:'preview:set-b.png'},[flowA.id]:null,unknown:null,
    })
    const noLink=create('Mesmo nome')
    expect(await cover(noLink.id)).toBeNull()
  })
  it('recupera o legado por pasta exata e ignora referências rejeitadas e inválidas',async()=>{
    const dir=folder('music-e'), music=create('E',dir), flow=create('E flow',dir,'flow')
    const denied=image(dir,'cenario.png'), invalid=image(dir,'cenario-broken.png'), outfit=image(dir,'roupa.png')
    flowStudioRepository.upsertTag({projectId:flow.id,name:'cenario',imagePaths:[denied,invalid]})
    getDb().prepare(`INSERT INTO flow_images_meta
      (id,project_id,local_path,name,tag_key,ref_type,origin,approval_status,reusable,upload_rights_consented,rights_review,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('reject-catalog-e',flow.id,denied,'Cenário','cenario','cenario','flow_tag','rejected',0,0,'unreviewed','2026-12-19','2026-12-19')
    expect(await cover(music.id)).toEqual({kind:'outfit',url:'preview:roupa.png'})
    expect(fs.existsSync(outfit)).toBe(true)
    expect(await cover(create('E outro',folder('separate')).id)).toBeNull()
  })
  it('encontra thumbs em Materiais/Thumbnails e limita lotes',async()=>{
    const dir=folder('music-f'), p=create('F',dir)
    const thumbs=path.join(dir,'Materiais','Thumbnails');fs.mkdirSync(thumbs,{recursive:true})
    image(thumbs,'arte escolhida.png')
    expect(await cover(p.id)).toEqual({kind:'thumbnail',url:'preview:arte escolhida.png'})
    await expect(getProjectCatalogCovers(Array.from({length:25},(_,i)=>String(i)),preview)).rejects.toThrow()
  })
})
