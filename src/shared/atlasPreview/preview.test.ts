import { describe, expect, it } from 'vitest'
import { defaultStage, projectEntities, projectPoint, spatialPrompt } from './stageGeometry'
import { displayImage, selectedImage, type PreviewProject, type PreviewScene } from './contracts'
import { ensureSceneTiming, montageReady, projectTimeline, sceneAt, productionManifest } from './timeline'
let i=0
const stage=defaultStage(()=>String(++i),['Lívia','Daniel'],[{name:'Músico',instrument:'Bateria'}])
function scene(overrides:Partial<PreviewScene>={}):PreviewScene{
  return {id:'s',title:'Cena',track:'singer',start:0,end:10,layoutId:stage.id,cameraId:stage.cameras[0].id,imagePrompt:'Cantor',videoPrompt:'',engine:'comfy',referenceIds:[],motion:[],locked:false,inputRevision:1,images:[{id:'i',path:'/i.png',url:'atlas-media://i',inputRevision:1,createdAt:'now'}],chosenImageId:'i',generation:null,...overrides}
}
function project(scenes:PreviewScene[]):PreviewProject{
 return {schemaVersion:1,id:'p',sourceProjectId:'original',trackId:'t',duration:10,name:'Música',channelName:null,masterPath:'/a.wav',masterUrl:'atlas-media://a',revision:1,mode:'manual',layoutId:stage.id,layouts:[stage],references:[],scenes,approvedRevision:null,flowProjectId:null,flowBatchId:null,createdAt:'now',updatedAt:'now'}
}
describe('Atlas Preview: StageSheet',()=>{
 it('projects fixed world coordinates consistently for frontal and reverse cameras',()=>{
  const point={x:2,y:0,z:1}
  expect(projectPoint(point,stage.cameras[0])!.x).toBeGreaterThan(.5)
  expect(projectPoint(point,stage.cameras[3])!.x).toBeLessThan(.5)
  expect(projectPoint({x:0,y:-20,z:1},stage.cameras[0])).toBeNull()
  const before=JSON.stringify(stage)
  expect(projectEntities(stage,stage.cameras[0]).map(p=>p.entity.name)).toContain('Daniel')
  expect(spatialPrompt(stage,stage.cameras[2])).toContain(stage.cameras[2].name)
  expect(JSON.stringify(stage)).toBe(before)
 })
})
describe('Atlas Preview: montagem sem geração de vídeo',()=>{
 it('preserves the approved frame until the new candidate is manually chosen',()=>{
  const original=scene()
  const next=scene({inputRevision:2,images:[...original.images,{...original.images[0],id:'new',inputRevision:2}]})
  expect(displayImage(next)?.id).toBe('i')
  expect(selectedImage(next)?.inputRevision).toBe(1)
  expect(montageReady(project([next]))).toBe(false)
  expect(montageReady(project([{...next,chosenImageId:'new'}]))).toBe(true)
 })
 it('uses one unchanged master with image clips at their real edit positions',()=>{
  const a=scene({start:0,end:6}),b=scene({id:'b',track:'audience',start:2,end:4}),c=scene({id:'c',start:6,end:10})
  expect(sceneAt([a,b,c],3)?.id).toBe('b')
  expect(sceneAt([a,b,c],4)?.id).toBe('s')
  expect(montageReady(project([a,b,c]))).toBe(true)
  expect(montageReady(project([a,b,{...c,start:7}]))).toBe(false)
  const {timeline,assets}=projectTimeline(project([a,b,c]))
  expect(timeline.clips.filter(c=>c.trackId==='master')).toMatchObject([{start:0,outPoint:10,volume:1,muted:false}])
  expect(timeline.clips.find(c=>c.id==='b')).toMatchObject({start:2,outPoint:2,muted:true})
  expect(assets.get('master')?.url).toBe('atlas-media://a')
 })
 it('only creates a dry-run production manifest for the approved revision',()=>{
  const p=project([scene()])
  expect(()=>productionManifest(p)).toThrow()
  const approved={...p,approvedRevision:p.revision}
  expect(productionManifest(approved)).toMatchObject({approvedRevision:1,masterPath:'/a.wav',scenes:[{start:0,end:10,engine:'comfy',framePath:'/i.png'}]})
  expect(()=>productionManifest({...approved,revision:2})).toThrow()
 })
 it('rejects time outside the master and overlapping motion segments',()=>{
  expect(()=>ensureSceneTiming(scene({end:11}),10)).toThrow()
  expect(()=>ensureSceneTiming(scene({motion:[{start:0,end:2,camera:'',action:''},{start:1,end:3,camera:'',action:''}]}),10)).toThrow()
  expect(()=>ensureSceneTiming(scene({motion:[{start:0,end:2,camera:'',action:''},{start:2,end:10,camera:'',action:''}]}),10)).not.toThrow()
 })
})
