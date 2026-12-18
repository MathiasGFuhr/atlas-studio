import { describe, expect, it } from 'vitest'
import { emptyProductionCenter, nextArtworkSelection, removeProductionArtwork, normalizeProductionConversationUrl, detectProductionProvider, productionFlowPath, productionPath, productionTab, type ProductionArtwork } from './productionCenter'
const art = (id:string,kind:ProductionArtwork['kind']):ProductionArtwork=>({id,kind,name:id,filePath:id,width:100,height:100,bytes:100,sha256:id,previewPath:id,createdAt:''})
describe('Central de produção — contratos',()=>{
  it('mantém rotas inequívocas por projeto',()=>{
    expect(productionPath('x/y','materials')).toBe('/musica/projetos/x%2Fy?aba=materials')
    expect(productionFlowPath('music','flow','references')).toBe('/musica/flow/estudio?projeto=flow&aba=references&producao=music')
    expect(productionTab('bad')).toBe('overview')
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
