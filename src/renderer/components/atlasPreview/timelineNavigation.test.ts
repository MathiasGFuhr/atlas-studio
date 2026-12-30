import { describe,expect,it,vi } from 'vitest'
import { attachPreviewTimelineNavigation,previewPanMoved,previewPanScroll,previewTimelineWidth,previewWheelIntent,previewWheelZoom,previewZoomAnchor,previewZoomLimits,previewZoomOffset,previewZoomScroll } from './timelineNavigation'

const wheel={deltaX:0,deltaY:100,deltaMode:0,shiftKey:false,ctrlKey:false,metaKey:false}
describe('Atlas Preview zoom and pan math',()=>{
  it('fits even a long song exactly into the visible timeline',()=>{
    const duration=247.56,viewport=1608,limits=previewZoomLimits(viewport,duration)
    expect(limits.min).toBeLessThan(8)
    expect(previewTimelineWidth(viewport,duration,limits.min)).toBeCloseTo(viewport-104)
    expect(previewZoomScroll({fraction:.5,offset:350},viewport-104,viewport)).toBe(0)
  })
  it('keeps the time under the mouse stationary when zooming',()=>{
    const viewport=900,oldWidth=6000,newWidth=10000,scroll=1200
    const offset=previewZoomOffset(530,30,viewport)
    const anchor=previewZoomAnchor(scroll,offset,oldWidth)
    const nextLeft=previewZoomScroll(anchor,newWidth,viewport)
    expect((nextLeft+offset)/newWidth).toBeCloseTo((scroll+offset)/oldWidth,10)
  })
  it('clamps zoom and scrolling at both ends',()=>{
    const limits=previewZoomLimits(1000,240)
    expect(previewWheelZoom(limits.min,500,limits)).toBe(limits.min)
    expect(previewWheelZoom(limits.max,-500,limits)).toBe(limits.max)
    expect(previewWheelZoom(24,-100,limits)).toBeGreaterThan(24)
    expect(previewWheelZoom(24,100,limits)).toBeLessThan(24)
    expect(previewZoomScroll({fraction:0,offset:108},3000,900)).toBe(0)
    expect(previewZoomScroll({fraction:1,offset:0},3000,900)).toBe(2204)
  })
  it('does not turn vertical wheel motion into horizontal motion',()=>{
    expect(previewWheelIntent({...wheel,deltaX:2},900,350)).toEqual({kind:'vertical',delta:100})
    expect(previewWheelIntent({...wheel,deltaY:-100},900,350)).toEqual({kind:'vertical',delta:-100})
    expect(previewWheelIntent({...wheel,shiftKey:true},900,350)).toEqual({kind:'horizontal',delta:100})
    expect(previewWheelIntent({...wheel,deltaX:140,deltaY:1},900,350)).toEqual({kind:'horizontal',delta:140})
    expect(previewWheelIntent({...wheel,ctrlKey:true},900,350)).toEqual({kind:'zoom',delta:100})
    expect(previewWheelIntent({...wheel,metaKey:true,deltaMode:1,deltaY:-2},900,350)).toEqual({kind:'zoom',delta:-36})
    expect(previewWheelIntent({...wheel,deltaMode:2,deltaY:1},900,350)).toEqual({kind:'vertical',delta:350})
  })
  it('distinguishes a small click movement from a pan and clamps viewport movement',()=>{
    expect(previewPanMoved(100,100,102,101)).toBe(false)
    expect(previewPanMoved(100,100,106,100)).toBe(true)
    expect(previewPanScroll(250,300,200,1000)).toBe(350)
    expect(previewPanScroll(250,300,600,1000)).toBe(0)
    expect(previewPanScroll(950,300,200,1000)).toBe(1000)
  })
})

// EventTarget harness exercises the actual attached DOM listeners (no Electron,
// actual images, music, or external jobs are necessary).
class FakeView extends EventTarget {
  getComputedStyle(el:FakeElement){return {overflowY:el.overflowY}}
}
class FakeElement extends EventTarget {
  scrollTop=0;scrollLeft=100;scrollWidth=3000;clientWidth=900;scrollHeight=350;clientHeight=350;clientLeft=0
  overflowY='auto';parentElement:FakeElement|null=null
  classes=new Set<string>()
  classList={add:(c:string)=>this.classes.add(c),remove:(c:string)=>this.classes.delete(c),contains:(c:string)=>this.classes.has(c)}
  captured:number|null=null
  ownerDocument!: {defaultView:FakeView;scrollingElement:FakeElement}
  isClip=false
  isGap=false
  closest(selector:string){
    if(selector.includes('[data-preview-clip-id]')&&selector.includes('[data-preview-gap-key]'))return this.isClip||this.isGap?this:null
    if(selector==='[data-preview-clip-id]')return this.isClip?this:null
    return this
  }
  getBoundingClientRect(){return {left:20}}
  setPointerCapture(id:number){this.captured=id}
  hasPointerCapture(id:number){return this.captured===id}
  releasePointerCapture(){this.captured=null}
}
function fixture(){
  const view=new FakeView(),node=new FakeElement(),page=new FakeElement()
  page.scrollHeight=1200;page.clientHeight=400;page.scrollTop=100
  node.parentElement=page
  node.ownerDocument=page.ownerDocument={defaultView:view,scrollingElement:page}
  const onZoom=vi.fn()
  const dispose=attachPreviewTimelineNavigation(node as unknown as HTMLElement,onZoom)
  const emit=(target:EventTarget,type:string,props:Record<string,unknown>={})=>{
    const event=new Event(type,{cancelable:true})
    for(const [key,value] of Object.entries(props))Object.defineProperty(event,key,{value})
    target.dispatchEvent(event)
    return event
  }
  const pointer=(target:EventTarget,type:string,x:number,y=200,extra:Record<string,unknown>={})=>emit(target,type,{pointerType:'mouse',pointerId:1,button:0,clientX:x,clientY:y,...extra})
  return {view,node,page,onZoom,dispose,emit,pointer}
}
describe('Atlas Preview timeline wheel and drag listeners',()=>{
  it('scrolls the page up/down without shifting clips on the timeline',()=>{
    const f=fixture()
    const e=f.emit(f.node,'wheel',{...wheel})
    expect(e.defaultPrevented).toBe(true)
    expect(f.page.scrollTop).toBe(200)
    expect(f.node.scrollLeft).toBe(100)
    f.emit(f.node,'wheel',{...wheel,deltaY:-80})
    expect(f.page.scrollTop).toBe(120)
    expect(f.node.scrollLeft).toBe(100)
    f.dispose()
  })
  it('consumes available vertical scroll then passes any remainder to the page',()=>{
    const f=fixture()
    f.node.scrollHeight=390;f.node.scrollTop=30
    f.emit(f.node,'wheel',{...wheel,deltaY:40})
    expect(f.node.scrollTop).toBe(40)
    expect(f.page.scrollTop).toBe(130)
    expect(f.node.scrollLeft).toBe(100)
    f.dispose()
  })
  it('handles Shift-wheel and trackpad horizontal wheel without moving page vertically',()=>{
    const f=fixture()
    f.emit(f.node,'wheel',{...wheel,shiftKey:true})
    expect(f.node.scrollLeft).toBe(200)
    f.emit(f.node,'wheel',{...wheel,deltaX:-60,deltaY:0})
    expect(f.node.scrollLeft).toBe(140)
    expect(f.page.scrollTop).toBe(100)
    f.dispose()
  })
  it('zooms with Ctrl-wheel around the actual cursor offset',()=>{
    const f=fixture()
    f.emit(f.node,'wheel',{...wheel,ctrlKey:true,deltaY:-100,clientX:424})
    expect(f.onZoom).toHaveBeenCalledWith(-100,300)
    expect(f.page.scrollTop).toBe(100)
    f.dispose()
  })
  it('keeps normal clicks, pans from empty space, and suppresses only the drag-generated click',()=>{
    const f=fixture()
    const sceneClick=vi.fn()
    f.node.addEventListener('click',sceneClick)
    f.pointer(f.node,'pointerdown',300)
    f.pointer(f.view,'pointermove',302)
    f.pointer(f.view,'pointerup',302)
    f.emit(f.node,'click',{detail:1})
    expect(sceneClick).toHaveBeenCalledTimes(1)
    expect(f.node.scrollLeft).toBe(100)
    // Drag left over an empty track and release outside the scroll container.
    f.pointer(f.node,'pointerdown',300)
    f.pointer(f.view,'pointermove',200)
    expect(f.node.scrollLeft).toBe(200)
    expect(f.node.classes.has('ap-timeline-panning')).toBe(true)
    f.pointer(f.view,'pointerup',200)
    expect(f.node.classes.has('ap-timeline-panning')).toBe(false)
    expect(f.emit(f.node,'click',{detail:1}).defaultPrevented).toBe(true)
    expect(sceneClick).toHaveBeenCalledTimes(1)
    f.pointer(f.node,'pointerdown',150)
    f.pointer(f.view,'pointerup',150)
    f.emit(f.node,'click',{detail:1})
    expect(sceneClick).toHaveBeenCalledTimes(2)
    f.dispose()
  })
  it('reserves ordinary clip and gap left-drag for editing but keeps Alt+drag for navigation',()=>{
    const f=fixture();f.node.isClip=true
    f.pointer(f.node,'pointerdown',300)
    f.pointer(f.view,'pointermove',200)
    expect(f.node.scrollLeft).toBe(100)
    f.pointer(f.view,'pointerup',200)
    f.pointer(f.node,'pointerdown',300,200,{altKey:true})
    f.pointer(f.view,'pointermove',200)
    expect(f.node.scrollLeft).toBe(200)
    f.pointer(f.view,'pointerup',200)
    f.node.isClip=false;f.node.isGap=true
    f.pointer(f.node,'pointerdown',300)
    f.pointer(f.view,'pointermove',200)
    expect(f.node.scrollLeft).toBe(200)
    f.pointer(f.view,'pointerup',200)
    f.pointer(f.node,'pointerdown',300,200,{altKey:true})
    f.pointer(f.view,'pointermove',200)
    expect(f.node.scrollLeft).toBe(300)
    f.dispose()
  })
  it('supports mouse middle drag, not native autoscroll, and removes listeners on cleanup',()=>{
    const f=fixture()
    expect(f.pointer(f.node,'pointerdown',100,200,{button:1}).defaultPrevented).toBe(true)
    f.pointer(f.view,'pointermove',200)
    expect(f.node.scrollLeft).toBe(0)
    f.dispose()
    expect(f.node.classes.has('ap-timeline-panning')).toBe(false)
    const e=f.emit(f.node,'wheel',{...wheel})
    expect(e.defaultPrevented).toBe(false)
    expect(f.page.scrollTop).toBe(100)
  })
})
