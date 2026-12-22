import {describe,expect,it} from 'vitest'
import type { PreviewScene } from '../../../shared/atlasPreview/contracts'
import { ensureSceneTiming } from '../../../shared/atlasPreview/timeline'
import { canEditPreviewClip } from './usePreviewClipEditing'
import { clipTimingChanged,previewClipTiming,sceneWithClipTiming } from './timelineClipEditing'
const scene=(id:string,start:number,end:number,track:PreviewScene['track']='band'):PreviewScene=>({id,start,end,track,title:id,imagePrompt:'Frame',videoPrompt:'Camera',engine:'flow',layoutId:'layout',cameraId:'cam',referenceIds:['ref'],motion:[],locked:false,inputRevision:2,images:[],chosenImageId:null,generation:null})
describe('Atlas Preview direct clip editing',()=>{
  const clip=scene('clip',4,8),before=scene('before',0,2),after=scene('after',12,15),overlay=scene('overlay',3,9,'audience'),all=[before,clip,after,overlay]
  it('moves a scene horizontally without changing duration, even over another lane',()=>{
    expect(previewClipTiming(clip,all,20,'move',2)).toEqual({start:6,end:10})
    expect(previewClipTiming(clip,all,20,'move',-1.25)).toEqual({start:2.75,end:6.75})
    expect(previewClipTiming(clip,all,20,'move',-99)).toEqual({start:2,end:6})
    expect(previewClipTiming(clip,all,20,'move',99)).toEqual({start:16,end:20})
  })
  it('never overlaps the same track or pushes other clips; can move into a different gap',()=>{
    expect(previewClipTiming(clip,all,20,'move',5)).toEqual({start:8,end:12})
    expect(previewClipTiming(clip,all,20,'move',11)).toEqual({start:15,end:19})
    const full=[scene('first',0,4),clip,scene('last',8,20)]
    expect(previewClipTiming(clip,full,20,'move',9)).toEqual({start:4,end:8})
    expect(all[2]).toEqual(after)
  })
  it('resizes either edge independently, bounded by neighbors, music length, and minimum duration',()=>{
    expect(previewClipTiming(clip,all,20,'trim-start',-4)).toEqual({start:2,end:8})
    expect(previewClipTiming(clip,all,20,'trim-start',1)).toEqual({start:5,end:8})
    expect(previewClipTiming(clip,all,20,'trim-end',99)).toEqual({start:4,end:12})
    expect(previewClipTiming(clip,all,20,'trim-end',-1)).toEqual({start:4,end:7})
    for(const kind of ['trim-start','trim-end'] as const){const timing=previewClipTiming(clip,all,20,kind,kind==='trim-start'?100:-100);expect(timing.end-timing.start).toBeGreaterThanOrEqual(.05);expect(()=>ensureSceneTiming(sceneWithClipTiming(clip,timing),20)).not.toThrow()}
  })
  it('retimes relative motion proportionally but preserves visual inputs, directions, and identity',()=>{
    const s={...clip,motion:[{start:0,end:1,camera:'Dolly',action:'Bateria'},{start:1,end:4,camera:'Pan',action:'Guitarra'}]}
    const resize=sceneWithClipTiming(s,{start:4,end:6})
    expect(resize.motion).toEqual([{start:0,end:.5,camera:'Dolly',action:'Bateria'},{start:.5,end:2,camera:'Pan',action:'Guitarra'}])
    expect(resize).toMatchObject({track:s.track,imagePrompt:s.imagePrompt,videoPrompt:s.videoPrompt,cameraId:s.cameraId,referenceIds:s.referenceIds})
    expect(sceneWithClipTiming(s,{start:8,end:12}).motion).toEqual(s.motion)
    expect(()=>ensureSceneTiming(resize,20)).not.toThrow()
    expect(s.motion[1].end).toBe(4)
  })
  it('does not edit locked scenes, active generation, or busy automatic production',()=>{
    expect(canEditPreviewClip(clip,false)).toBe(true)
    expect(canEditPreviewClip({...clip,locked:true},false)).toBe(false)
    for(const status of ['queued','running','uncertain'] as const)expect(canEditPreviewClip({...clip,generation:{id:'g',inputRevision:2,flowSceneId:'x',status}},false)).toBe(false)
    expect(canEditPreviewClip(clip,true)).toBe(false)
    expect(clipTimingChanged(clip,previewClipTiming(clip,all,20,'move',0))).toBe(false)
  })
})
