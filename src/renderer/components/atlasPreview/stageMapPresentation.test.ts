import { describe, expect, it } from 'vitest'
import { defaultStage } from '../../../shared/atlasPreview/stageGeometry'
import { labelAttachment, mapExtent, mapLabels, stageMapItems, type MapRect } from './stageMapPresentation'

let serial=0
const example=()=>defaultStage(()=>String(++serial),['Daniel de Jesus'],[
  {name:'Felipe Rocha',instrument:'Bateria acústica de madeira escura com peles claras e pratos de bronze'},
  {name:'Caio Moreira',instrument:'Violão acústico sunburst'},
  {name:'Lucas Ribeiro',instrument:'Violão acústico preto'},
  {name:'Rodrigo Lima',instrument:'Guitarra elétrica Telecaster sunburst'},
  {name:'Marcelo Alves',instrument:'Baixo elétrico preto com braço claro'},
])
const overlaps=(a:MapRect,b:MapRect)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y
const anchorsFor=(width:number,height:number)=>{
  const layout=example(),scale=Math.min(width-38,height-58)/(2*mapExtent(layout))
  return {layout,anchors:stageMapItems(layout).map(item=>({item,point:{x:width/2+item.position.x*scale,y:height/2-item.position.y*scale}}))}
}

describe('StageSheet presentation',()=>{
  it('uses short names on map without changing full identities or world positions',()=>{
    const layout=example(),snapshot=structuredClone(layout),items=stageMapItems(layout)
    const drummer=items.find(i=>i.label==='Felipe Rocha')!
    expect(drummer.detail).toBe('Bateria acústica de madeira escura com peles claras e pratos de bronze')
    expect(drummer.name).toBe(layout.entities[1].name)
    expect(items.find(i=>i.code==='C1')?.label).toBe('Frontal')
    expect(new Set(items.map(i=>i.code)).size).toBe(items.length)
    expect(layout).toEqual(snapshot)
  })

  it.each([[320,310],[500,512],[680,604],[900,700]])('places readable callouts within a %d × %d map without overlap', (width,height)=>{
    const {layout,anchors}=anchorsFor(width,height)
    const selected=layout.entities[0].id
    const labels=mapLabels(anchors,width,height,selected)
    expect(labels.length).toBeGreaterThanOrEqual(3)
    expect(labels[0].anchor.item.id).toBe(selected)
    for(const [i,label] of labels.entries()){
      expect(label.x).toBeGreaterThanOrEqual(8)
      expect(label.y).toBeGreaterThanOrEqual(29)
      expect(label.x+label.width).toBeLessThanOrEqual(width-8)
      expect(label.y+label.height).toBeLessThanOrEqual(height-29)
      expect(labels.slice(i+1).some(other=>overlaps(label,other))).toBe(false)
      expect(anchors.some(({point})=>overlaps(label,{x:point.x-19,y:point.y-19,width:38,height:38}))).toBe(false)
      const attach=labelAttachment(label)
      expect(attach.x).toBeGreaterThanOrEqual(label.x)
      expect(attach.x).toBeLessThanOrEqual(label.x+label.width)
    }
  })
  it('keeps all identities available when several people occupy exactly the same point',()=>{
    const {anchors}=anchorsFor(500,512)
    const crowded=anchors.map(a=>({...a,point:{x:250,y:256}}))
    const selected=crowded.at(-1)!.item.id
    const labels=mapLabels(crowded,500,512,selected)
    expect(labels[0].anchor.item.id).toBe(selected)
    expect(crowded).toHaveLength(anchors.length)
    for(const [i,label] of labels.entries())expect(labels.slice(i+1).some(other=>overlaps(label,other))).toBe(false)
  })
  it('fits subjects and camera targets outside the stage without moving them',()=>{
    const layout=example()
    layout.cameras[0].position.x=40
    layout.cameras[1].target.y=-60
    expect(mapExtent(layout)).toBe(62)
    expect(layout.cameras[0].position.x).toBe(40)
    expect(layout.cameras[1].target.y).toBe(-60)
  })
})
