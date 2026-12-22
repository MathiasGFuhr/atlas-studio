import { describe, expect, it } from 'vitest'
import { defaultStage } from '../../../shared/atlasPreview/stageGeometry'
import { renderStageGuide } from './stageGuide'
describe('StageSheet local camera guide',()=>{
 it('creates a deterministic valid PNG and changes only with the requested geometry',()=>{
  let i=0
  const layout=defaultStage(()=>String(++i),['Cantor'],[{name:'Baterista',instrument:'Bateria'}])
  const a=renderStageGuide(layout,layout.cameras[0],320,180)
  expect(a.subarray(0,8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]))
  expect(a.readUInt32BE(16)).toBe(320)
  expect(a.readUInt32BE(20)).toBe(180)
  expect(renderStageGuide(layout,layout.cameras[0],320,180)).toEqual(a)
  expect(renderStageGuide(layout,layout.cameras[1],320,180)).not.toEqual(a)
  const moved=structuredClone(layout);moved.entities[0].position.x+=2
  expect(renderStageGuide(moved,moved.cameras[0],320,180)).not.toEqual(a)
 })
})
