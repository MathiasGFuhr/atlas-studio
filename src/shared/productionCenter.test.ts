import { describe, expect, it } from 'vitest'
import { namedProjectArtworkKind, emptyProductionCenter, nextArtworkSelection, removeProductionArtwork, normalizeProductionConversationUrl, detectProductionProvider, productionFlowPath, productionPath, productionTab, productionNavigationContext, projectCalendarPath, type ProductionArtwork } from './productionCenter'
const art = (id:string,kind:ProductionArtwork['kind']):ProductionArtwork=>({id,kind,name:id,filePath:id,width:100,height:100,bytes:100,sha256:id,previewPath:id,createdAt:''})
describe('Central de produção — contratos',()=>{
  it('reconhece somente os nomes de publicação exatos e extensões aceitas',()=>{
    for (const name of ['thumb.png','THUMB.JPG','Thumb.JPEG','thumb.webp']) expect(namedProjectArtworkKind(name)).toBe('thumbnail')
    for (const name of ['somvibe.PNG','SomVibe.jpg','SOMVIBE.jpeg','somvibe.webp']) expect(namedProjectArtworkKind(name)).toBe('cover')
    for (const name of ['thumbnail.png','thumb-2.jpg','somvibe (1).png','other.png','thumb.gif','somvibe.mp4','sub/thumb.png','thumb.jpg.exe']) expect(namedProjectArtworkKind(name)).toBeNull()
  })
  it('mantém rotas inequívocas por projeto',()=>{
    expect(productionPath('x/y','publication')).toBe('/musica/projetos/x%2Fy?aba=publication')
    expect(productionFlowPath('music','flow','references')).toBe('/musica/flow/estudio?projeto=flow&aba=references&producao=music')
    expect(productionPath('p1','files')).toBe('/musica/projetos/p1?aba=files')
    expect(productionNavigationContext('/musica/projetos/p1','?aba=files')).toEqual({projectId:'p1',tab:'files'})
    expect(productionTab('bad')).toBe('overview')
  })
  it('mantém a navegação global independente de qualquer projeto lembrado',()=>{
    for(const route of ['/','/musica','/musica/faixas','/musica/flow/estudio','/canais','/configuracoes']){
      expect(productionNavigationContext(route,'?producao=last')).toBeNull()
    }
    expect(productionNavigationContext('/editor/e1','')).toBeNull()
    // A galeria só tem projeto quando foi aberta de dentro dele.
    expect(productionNavigationContext('/editor','')).toBeNull()
    expect(productionNavigationContext('/editor','?cantor=c1&producao=p1')).toEqual({projectId:'p1',tab:'editor'})
    expect(productionNavigationContext('/musica/faixas/t1','')).toBeNull()
  })
  it('mostra as ferramentas apenas no contexto explícito e identifica a etapa correta',()=>{
    // Endereços antigos das artes caem na Publicação, onde elas ficam.
    expect(productionNavigationContext('/musica/projetos/p1','?aba=materials')).toEqual({projectId:'p1',tab:'publication'})
    expect(productionNavigationContext('/musica/projetos/p%2F2','')).toEqual({projectId:'p/2',tab:'overview'})
    expect(productionNavigationContext('/editor/edit1','?producao=p2')).toEqual({projectId:'p2',tab:'editor'})
    expect(productionNavigationContext('/musica/faixas/track1','?producao=p2')).toEqual({projectId:'p2',tab:'cuts'})
    expect(productionNavigationContext('/musica/flow/estudio','?projeto=f1&aba=images&producao=p3')).toEqual({projectId:'p3',tab:'flow'})
    expect(productionNavigationContext('/musica/lipsync','?producao=p3')).toEqual({projectId:'p3',tab:'lipsync'})
    expect(productionNavigationContext('/shorts/job','?projectId=p4')).toEqual({projectId:'p4',tab:'shorts'})
  })
  it('leva do projeto ao calendário do cantor e marca a aba Calendário',()=>{
    expect(projectCalendarPath({id:'p1',channelId:'c1'})).toBe('/canais/c1?producao=p1')
    expect(projectCalendarPath({id:'p1',channelId:'c1',scheduledVideoChannelId:'c2'})).toBe('/canais/c2?producao=p1')
    expect(projectCalendarPath({id:'p1',channelId:null})).toBeNull()
    expect(productionNavigationContext('/canais/c1','?producao=p1')).toEqual({projectId:'p1',tab:'calendar'})
  })
  it('acompanha o projeto ativo apenas no LipSync sem origem de produção',()=>{
    expect(productionNavigationContext('/musica/lipsync','','p1')).toEqual({projectId:'p1',tab:'lipsync'})
    expect(productionNavigationContext('/musica/lipsync','','p2')).toEqual({projectId:'p2',tab:'lipsync'})
    expect(productionNavigationContext('/musica/lipsync','?producao=p3','p2')).toEqual({projectId:'p3',tab:'lipsync'})
    expect(productionNavigationContext('/musica/lipsync','','')).toBeNull()
    expect(productionNavigationContext('/editor/edit1','?producao=p1','p2')).toEqual({projectId:'p1',tab:'editor'})
    for(const route of ['/','/musica','/musica/faixas','/editor','/editor/e1','/musica/flow/estudio','/canais','/configuracoes']){
      expect(productionNavigationContext(route,'','p2')).toBeNull()
    }
  })
  it('aceita links privados HTTPS e não permite protocolos executáveis ou credenciais',()=>{
    expect(normalizeProductionConversationUrl(' https://chatgpt.com/c/abc ')).toBe('https://chatgpt.com/c/abc')
    expect(detectProductionProvider('https://claude.ai/chat/a')).toBe('Claude')
    for(const url of ['javascript:alert(1)','file:///secret','http://chatgpt.com','https://user:pass@chatgpt.com','https://']) expect(()=>normalizeProductionConversationUrl(url)).toThrow()
  })
  it('seleciona versões por tipo e mantém os arquivos ao remover metadados',()=>{
    let d={...emptyProductionCenter(),artworks:[art('a','thumbnail'),art('b','thumbnail'),art('c','cover')]}
    d=nextArtworkSelection(nextArtworkSelection(d,'b'),'c')
    expect(d.primaryThumbnailId).toBe('b')
    expect(d.primaryCoverId).toBe('c')
    d=removeProductionArtwork(d,'b')
    expect(d.primaryThumbnailId).toBe('a')
    expect(d.primaryCoverId).toBe('c')
    expect(()=>nextArtworkSelection(d,'other')).toThrow()
  })
})

describe('aba Clipe', () => {
  it('mantém o projeto ao abrir o Atlas Preview ou o Live Director', () => {
    expect(productionNavigationContext('/atlas-preview', '?preview=p1&producao=a')).toEqual({ projectId: 'a', tab: 'clip' })
    expect(productionNavigationContext('/live-director', '?cantor=channel%3Ac&show=a')).toEqual({ projectId: 'a', tab: 'clip' })
    expect(productionNavigationContext('/atlas-preview', '?cantor=channel%3Ac')).toBeNull()
  })
})
