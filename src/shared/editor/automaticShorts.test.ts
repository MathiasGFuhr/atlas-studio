import { describe, expect, it } from 'vitest'
import { centerShortWatermark, planAutomaticShorts } from './automaticShorts'
import { createEmptyTimeline, insertAssetClip, makeWatermark, upsertWatermark, EDITOR_PLACEHOLDER_ASSET_PREFIX } from './timelineOps'
import { watermarkOverlayXy, watermarkCssPosition, watermarkWidthPx } from './watermark'
import { buildEditorExportPlan } from './exportPlan'
import { centeredShortLogo, DEFAULT_LOGO_SETTINGS } from '../shortsLogo'

const full = () => insertAssetClip(createEmptyTimeline(), { id: 'clip', kind: 'video', duration: 150 }).timeline

describe('Shorts automáticos', () => {
  it.each([2,3] as const)('seleciona %i cortes distintos de até 30 s', (count) => {
    const cuts = planAutomaticShorts(full(), count)
    expect(cuts).toHaveLength(count)
    for (const [i,cut] of cuts.entries()) {
      expect(cut.end-cut.start).toBeCloseTo(30)
      expect(cut.start).toBeGreaterThanOrEqual(i ? cuts[i-1].end : 0)
      expect(cut.end).toBeLessThanOrEqual(150)
    }
  })
  it('não gera cortes vazios nem repete trechos quando não há mídia suficiente', () => {
    expect(planAutomaticShorts(createEmptyTimeline(), 3)).toEqual([])
    const short = insertAssetClip(createEmptyTimeline(), {id:'clip',kind:'video',duration:18}).timeline
    expect(planAutomaticShorts(short,3)).toHaveLength(1)
    const audio = insertAssetClip(createEmptyTimeline(), {id:'audio',kind:'audio',duration:120}).timeline
    expect(planAutomaticShorts(audio,3)).toEqual([])
  })
  it('evita reservas editoriais pendentes mesmo quando existe vídeo atrás', () => {
    const timeline = full()
    const clip = timeline.clips[0]!
    const incomplete = {...timeline,clips:[...timeline.clips,{...clip,id:'placeholder',assetId:EDITOR_PLACEHOLDER_ASSET_PREFIX+'scene',start:0,inPoint:0,outPoint:50}]}
    const cuts=planAutomaticShorts(incomplete,3)
    expect(cuts).toHaveLength(2)
    expect(cuts.every(c=>c.start>=50)).toBe(true)
  })
  it('prioriza marcadores musicais compatíveis', () => {
    const cuts = planAutomaticShorts({...full(),musicalCuts:[{timeSec:15,label:'Refrão',kind:'section'}]},3)
    expect(cuts[0].start).toBe(15)
  })
  it('centraliza a marca apenas no Short, com opacidade e tamanho adequados', () => {
    const mark = makeWatermark('logo',{ corner:'top-right', opacity:0.8 })
    const source = upsertWatermark(full(),mark)
    const short = centerShortWatermark(source)
    expect(short.watermarks[0]).toMatchObject({assetId:'logo',corner:'center',opacity:0.3,scale:0.4})
    expect(source.watermarks[0]).toEqual(mark)
    expect(watermarkOverlayXy('center','20')).toEqual({x:'(main_w-overlay_w)/2',y:'(main_h-overlay_h)/2'})
    expect(watermarkCssPosition('center',0)).toEqual({top:'50%',left:'50%',transform:'translate(-50%, -50%)'})
    expect(watermarkWidthPx({width:1080},short.watermarks[0])).toBe(432)
    const plan=buildEditorExportPlan({timeline:short,assets:{clip:{path:'clip.mp4',kind:'video',hasAudio:true},logo:{path:'logo.png',kind:'image',hasAudio:false}},width:1080,height:1920,outputPath:'short.mp4'})
    expect(plan.filterGraph).toContain('(main_w-overlay_w)/2')
    expect(plan.filterGraph).toContain('(main_h-overlay_h)/2')
  })
  it('protege a posição e limita a opacidade das marcas anteriores do Shorts Studio', () => {
    expect(centeredShortLogo({...DEFAULT_LOGO_SETTINGS,position:'custom',x:0.9,y:0.1,opacity:0.9})).toMatchObject({position:'center',x:0.5,y:0.5,opacity:0.45})
  })
})
