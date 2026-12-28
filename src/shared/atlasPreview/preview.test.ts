import { describe, expect, it } from 'vitest'
import { defaultStage, projectEntities, projectPoint, spatialPrompt } from './stageGeometry'
import { beatLightsPrompt } from './sceneRealism'
import { PREVIEW_LANES, resolvePreviewVideoEngine, sceneLane, STAGE_NAME_MAX_LENGTH, StageLayoutSchema, dependentReferenceJobs, displayImage, formatPreviewError, selectedImage, toSceneDraft, type PreviewProject, type PreviewReferenceJob, type PreviewScene } from './contracts'
import { planGapClose, visibleSpan, ensureSceneTiming, inspectPreviewMontage, planShortGapRepairs, previewMontageGaps, montageReady, projectTimeline, sceneAt, productionManifest } from './timeline'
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
 it('normalizes long musician descriptions and always produces a schema-valid StageLayout',()=>{
  let seq=0
  const mediumInstrument='Guitarra elétrica Fender Telecaster sunburst vintage com escudo creme, captadores single-coil e correia de couro marrom'
  const hugeInstrument='Teclado arranjador profissional de 88 teclas pesadas com estante em X preta, pedal de sustain metálico, módulo de pads ambientes, rack de efeitos ao lado direito, banco estofado escuro e acabamento em madeira natural acetinada '.repeat(2)
  const layout=defaultStage(()=>'id-'+(++seq),['Artista Principal'],[
    {name:'Guitarrista',instrument:mediumInstrument},
    {name:'Tecladista',instrument:hugeInstrument},
    {name:'   ',instrument:''},
  ])
  const parsed=StageLayoutSchema.parse(layout)
  expect(parsed.entities[1].name).toBe('Guitarrista · '+mediumInstrument)
  expect(parsed.entities[1].name.length).toBeGreaterThan(100)
  expect(parsed.entities[1].name.length).toBeLessThanOrEqual(STAGE_NAME_MAX_LENGTH)
  expect(parsed.entities[2].name.length).toBeGreaterThan(200)
  expect(parsed.entities[2].name.length).toBeLessThanOrEqual(STAGE_NAME_MAX_LENGTH)
  expect(parsed.entities[2].name).toBe(parsed.entities[2].name.trim())
  expect(parsed.entities[2].name.startsWith('Tecladista · ')).toBe(true)
  expect(parsed.entities[3].name).toBe('Músico')
 })
 it('formats serialized Zod validation arrays into readable Portuguese messages',()=>{
  const raw=`Error invoking remote method 'atlasPreview:startAutomatic': Error: [{"origin":"string","code":"too_big","maximum":100,"inclusive":true,"path":["entities",4,"name"],"message":"Too big: expected string to have <=100 characters"},{"origin":"string","code":"too_big","maximum":100,"inclusive":true,"path":["entities",5,"name"],"message":"Too big: expected string to have <=100 characters"}]`
  const formatted=formatPreviewError(new Error(raw))
  expect(formatted).toContain('integrantes/itens do palco #5 → nome excede o limite de 100 caracteres')
  expect(formatted).toContain('integrantes/itens do palco #6 → nome excede o limite de 100 caracteres')
  expect(formatted).not.toContain('"origin"')
  expect(formatPreviewError(new Error("Error invoking remote method 'atlasPreview:get': Error: Projeto Preview inválido."))).toBe('Projeto Preview inválido.')
 })
 it('computes transitive downstream dependent references accurately',()=>{
  const job=(key:string,dependencies:string[]=[]):PreviewReferenceJob=>({key,title:key,role:'stage',prompt:'p',dependencies,sourceIds:[],status:'ready'})
  const refs=[job('singer'),job('band'),job('microphone'),job('stage',['microphone']),job('audience',['stage']),job('front',['singer','band','stage']),job('rear',['front','stage','audience']),job('left',['front','stage']),job('right',['front','stage'])]
  expect(dependentReferenceJobs(refs,'stage').map(j=>j.key)).toEqual(['audience','front','rear','left','right'])
  expect(dependentReferenceJobs(refs,'band').map(j=>j.key)).toEqual(['front','rear','left','right'])
  expect(dependentReferenceJobs(refs,'rear')).toEqual([])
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
 it('mede o trecho visível com sobra na troca e nunca deixa uma tomada menor que 3 s',()=>{
  const near=(s:{start:number;end:number}|null,a:number,b:number)=>{expect(s!.start).toBeCloseTo(a,6);expect(s!.end).toBeCloseTo(b,6)}
  near(visibleSpan({start:0,end:8},[{start:6,end:9}]),0,6.1)
  near(visibleSpan({start:0,end:8},[]),0,8)
  near(visibleSpan({start:0,end:8},[{start:3,end:4}]),0,8)
  near(visibleSpan({start:0,end:5},[{start:-1,end:2},{start:3,end:6}]),1,4)
  near(visibleSpan({start:0,end:5},[{start:0,end:4}]),2,5)
  near(visibleSpan({start:0,end:2},[{start:0,end:1}]),0,2)
  expect(visibleSpan({start:0,end:5},[{start:0,end:3},{start:3,end:5}])).toBeNull()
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
 it('explains an approved-frame montage blocked by short timeline gaps and offers exact repairs',()=>{
  const a=scene({id:'a',track:'band',start:0,end:4.998,motion:[{start:0,end:4.998,camera:'Dolly',action:'Play'}]}),b=scene({id:'b',track:'singer',start:5,end:9.9})
  const p=project([a,b])
  const check=inspectPreviewMontage(p)
  expect(check).toMatchObject({approvedCount:2,unapproved:[],missing:[],processing:[],canApproveDisplayed:false,ready:false,gaps:[{start:4.998,end:5},{start:9.9,end:10}]})
  const repairs=planShortGapRepairs(p)
  expect(repairs).toHaveLength(2)
  expect(repairs[0]).toMatchObject({sceneId:'a',draft:{start:0,end:5,motion:a.motion}})
  expect(repairs[1]).toMatchObject({sceneId:'b',draft:{start:5,end:10}})
  const repaired=project([a,b].map(s=>({...s,...repairs.find(r=>r.sceneId===s.id)?.draft})))
  expect(montageReady(repaired)).toBe(true)
  expect(repaired.scenes.map(s=>s.chosenImageId)).toEqual([a.chosenImageId,b.chosenImageId])
  expect(p.scenes[0].end).toBe(4.998)
 })
 it('does not mistake spaces in individual lanes for missing montage coverage',()=>{
  const a=scene({id:'a',track:'band',start:0,end:4.9}),b=scene({id:'b',track:'singer',start:5,end:10}),c=scene({id:'c',track:'audience',start:4.8,end:5.5})
  expect(previewMontageGaps(project([b,c,a]))).toEqual([])
  expect(planShortGapRepairs(project([b,c,a]))).toEqual([])
  expect(montageReady(project([b,c,a]))).toBe(true)
 })
 it('preserves absolute motion times when extending the beginning and refuses large, unavailable or locked gaps',()=>{
  const a=scene({id:'a',track:'band',start:.1,end:5,motion:[{start:0,end:1,camera:'Pan',action:'Play'}]}),b=scene({id:'b',track:'band',start:5.7,end:10,locked:true})
  const repairs=planShortGapRepairs(project([a,b]))
  expect(repairs).toHaveLength(1)
  expect(repairs[0].draft).toMatchObject({start:0,end:5,motion:[{start:.1,end:1.1}]})
  expect(planShortGapRepairs(project([{...a,locked:true},b]))).toEqual([])
  expect(planShortGapRepairs(project([{...a,chosenImageId:null},b]))).toEqual([])
  expect(planShortGapRepairs(project([scene({track:'audience',engine:'flow',start:.1,end:8.05}),scene({id:'b',track:'singer',start:8.05,end:10})]))).toEqual([])
 })
 it('fecha um trecho vazio esticando as vizinhas, sem criar cena',()=>{
  const band=scene({id:'a',track:'band',start:0,end:3}),singer=scene({id:'b',start:5,end:10})
  // Uma vizinha basta: banda antes do cantor, que cantaria sem voz.
  expect(planGapClose(project([band,singer]),{start:3,end:5})).toMatchObject([{sceneId:'a',draft:{start:0,end:5}}])
  // Sem espaço numa só (Flow vai até 8 s), as duas dividem e não sobra lacuna.
  const flowA=scene({id:'a',track:'broll',engine:'flow',start:0,end:4}),flowB=scene({id:'b',track:'broll',engine:'flow',start:9,end:15})
  const p={...project([flowA,flowB]),duration:15},plan=planGapClose(p,{start:4,end:9})!
  expect(plan.map(r=>r.sceneId)).toEqual(['a','b'])
  expect(previewMontageGaps({...p,scenes:p.scenes.map(s=>({...s,...plan.find(r=>r.sceneId===s.id)!.draft}))})).toEqual([])
  for(const r of plan)expect(r.draft.end-r.draft.start).toBeLessThanOrEqual(8+1e-6)
  // Travadas ou grande demais: não há como fechar.
  expect(planGapClose(project([{...band,locked:true},{...singer,locked:true}]),{start:3,end:5})).toBeNull()
  expect(planGapClose({...project([flowA]),duration:60},{start:4,end:60})).toBeNull()
 })
 it('separa a plateia que canta (LipSync) da que só reage (Flow)',()=>{
  expect(sceneLane(scene({track:'audience',singing:true})).id).toBe('audience-lipsync')
  expect(sceneLane(scene({track:'audience',singing:false})).id).toBe('audience-flow')
  expect(sceneLane(scene({track:'audience',imagePrompt:'Fans singing along'})).id).toBe('audience-lipsync')
  expect(sceneLane(scene({track:'band'})).id).toBe('band')
  for(const lane of PREVIEW_LANES)expect(sceneLane({track:lane.track,singing:lane.singing,stageLights:lane.stageLights}).id).toBe(lane.id)
 })
 it('palco + luzes vai para o ComfyUI ouvindo a música; o B-roll comum segue no Flow',()=>{
  const far=scene({track:'broll',stageLights:true,videoPrompt:'Camera locked on a tripod.'})
  expect(resolvePreviewVideoEngine(far)).toBe('comfy')
  expect(resolvePreviewVideoEngine(scene({track:'broll'}))).toBe('flow')
  expect(resolvePreviewVideoEngine(scene({track:'audience',singing:false,stageLights:true}))).toBe('flow')
  expect(toSceneDraft(far).stageLights).toBe(true)
  const prompt=buildPreviewVideoPrompt(project([far]),far)
  expect(prompt).toContain('in time with the music in the provided audio')
  expect(prompt).not.toMatch(/lip[- ]?sync|sings/i)
  expect(beatLightsPrompt(120)).toContain('one every 0.50 seconds')
  // Música rápida pulsa a cada duas batidas, para não virar estrobo.
  expect(beatLightsPrompt(180)).toContain('about 90 pulses')
 })
 it('distinguishes visible but unapproved frames from missing frames and outstanding jobs',()=>{
  const a=scene({id:'a',chosenImageId:null,start:0,end:5}),b=scene({id:'b',start:5,end:10})
  expect(inspectPreviewMontage(project([a,b]))).toMatchObject({approvedCount:1,canApproveDisplayed:true,unapproved:[a],ready:false,gaps:[]})
  const missing={...b,images:[],chosenImageId:null}
  expect(inspectPreviewMontage(project([a,missing]))).toMatchObject({canApproveDisplayed:false,missing:[missing],unapproved:[a]})
  const processing={...b,generation:{id:'job',flowSceneId:'remote',inputRevision:1,status:'uncertain' as const}}
  expect(inspectPreviewMontage(project([a,processing]))).toMatchObject({canApproveDisplayed:false,processing:[processing],ready:false})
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

import { buildPreviewVideoPrompt, fullyCovered, planPreviewVideos, previewVideoLabel } from './videoProduction'
describe('Produção de vídeo do Atlas Preview',()=>{
  it('does not generate fully covered scenes (including the union of overlays); keeps partial scenes',()=>{
    const base=scene({id:'base',start:0,end:10}),a=scene({id:'a',track:'band',start:0,end:4}),b=scene({id:'b',track:'audience',start:4,end:10,engine:'flow'})
    const p={...project([base,a,b]),approvedRevision:1}
    expect(fullyCovered(base,p.scenes)).toBe(true)
    expect(planPreviewVideos(p).scenes.find(s=>s.sceneId==='base')?.status).toBe('skipped')
    const gap={...b,start:4.1}
    expect(fullyCovered(base,[base,a,gap])).toBe(false)
  })
  it('reuses specialized LTX performance with the selected frame and camera; preserves time-coded directions',()=>{
    const s=scene({videoPrompt:'Slow dolly in',motion:[{start:1,end:3,camera:'Dolly',action:'Raises one hand'}]})
    const p={...project([s]),approvedRevision:1,captions:[{start:2,end:5,text:'Não inserir esta letra'}]}
    const prompt=buildPreviewVideoPrompt(p,s,'ltx-2.3-hq-a')
    expect(prompt).toMatch(/mouth|lip|jaw/i)
    expect(prompt).toContain('1.00–3.00s: Raises one hand')
    expect(prompt).toContain('supplied opening frame')
    expect(prompt).not.toContain('Não inserir esta letra')
    expect(planPreviewVideos(p).scenes[0]).toMatchObject({framePath:'/i.png',engine:'comfy',status:'waiting'})
    expect(()=>planPreviewVideos({...p,revision:2})).toThrow()
  })
  it('refrão dos dois juntos usa o canto em dueto; verso de um só, o canto normal',()=>{
    const p=project([scene()])
    const prompt=(voice?:'primary'|'both')=>buildPreviewVideoPrompt(p,scene({voice}),'ltx-2.3-hq-a')
    expect(prompt('both')).toContain('DUET VOCAL PRIORITY')
    expect(prompt('primary')).not.toContain('DUET VOCAL PRIORITY')
    expect(prompt('primary')).toBe(prompt())
    const brief='Dueto romântico ao entardecer'
    expect(buildPreviewVideoPrompt(p,scene({voice:'secondary',imagePrompt:brief}),'ltx-2.3-hq-a')).not.toContain('DUET VOCAL PRIORITY')
    expect(buildPreviewVideoPrompt(p,scene({imagePrompt:brief}),'ltx-2.3-hq-a')).toContain('DUET VOCAL PRIORITY')
    expect(toSceneDraft(scene({voice:'primary'})).voice).toBe('primary')
    expect(toSceneDraft(scene({voice:'primary',track:'band'}))).not.toHaveProperty('voice')
  })
  it('normalizes legacy band scenes to ComfyUI and uses the specialized instrumental prompt',()=>{
    const s=scene({track:'band',engine:'flow',title:'Baterista',imagePrompt:'Drummer playing drums'})
    const p={...project([s]),approvedRevision:1}
    expect(toSceneDraft(s).engine).toBe('comfy')
    expect(productionManifest(p).scenes[0].engine).toBe('comfy')
    expect(planPreviewVideos(p,'ltx-2.3-hq-a').scenes[0]).toMatchObject({engine:'comfy',framePath:'/i.png',start:0,end:10,status:'waiting'})
    expect(buildPreviewVideoPrompt(p,s,'ltx-2.3-hq-a')).toBe(buildPreviewVideoPrompt(p,{...s,engine:'comfy'},'ltx-2.3-hq-a'))
    for(const track of ['audience','broll'] as const){
      expect(planPreviewVideos({...p,scenes:[{...s,track}]}).scenes[0].engine).toBe('flow')
    }
  })
  it('uses the approved first frame for Flow and refuses to imply audio-conditioned lip sync there',()=>{
    const s=scene({track:'audience',engine:'flow',videoPrompt:'Audience waves, slow pan'})
    const p={...project([s]),approvedRevision:1}
    expect(planPreviewVideos(p).scenes[0].prompt).toContain('Audience waves, slow pan')
    // Regra fixa: um cantor nunca chega ao Flow, mesmo em planos antigos.
    expect(planPreviewVideos({...p,scenes:[{...s,track:'singer'}]}).scenes[0]).toMatchObject({engine:'comfy',status:'waiting'})
    expect(planPreviewVideos({...p,scenes:[{...s,singing:true}]}).scenes[0].engine).toBe('comfy')
    // Cena antiga, sem a marca, é reconhecida pelo texto criado pelo Atlas.
    expect(planPreviewVideos({...p,scenes:[{...s,imagePrompt:'open mouths naturally singing along with the chorus'}]}).scenes[0].engine).toBe('comfy')
    expect(planPreviewVideos({...p,scenes:[{...s,imagePrompt:'closed mouths and NO singing'}]}).scenes[0].engine).toBe('flow')
  })
  it('substitutes videos without moving or stretching clips or adding another audio track',()=>{
    const s=scene({start:1.25,end:6.75})
    const video={path:'/render.mp4',url:'atlas-media://render',duration:8,width:1600,height:896,fps:30}
    const data=projectTimeline(project([s]),new Map([[s.id,video]]))
    const clip=data.timeline.clips.find(c=>c.id===s.id)!
    expect(clip).toMatchObject({start:1.25,inPoint:0,outPoint:5.5,sourceDuration:8,muted:true,volume:0})
    expect(data.assets.get(clip.assetId)).toMatchObject({kind:'video',sourcePath:'/render.mp4'})
    expect(data.timeline.clips.filter(c=>!c.muted)).toHaveLength(1)
  })
  it('marks where each sung take sits in the music, and leaves silent pictures free to move',()=>{
    const video={path:'/render.mp4',url:'atlas-media://render',duration:8,width:1600,height:896,fps:30}
    const singer=scene({id:'singer',start:1.25,end:6.75}),broll=scene({id:'broll',track:'broll',engine:'flow',start:6.75,end:10})
    const {timeline}=projectTimeline(project([singer,broll]),new Map([['singer',video],['broll',{...video,path:'/b.mp4'}]]))
    expect(timeline.clips.find(c=>c.id==='singer')!.syncAnchorSec).toBe(1.25)
    expect(timeline.clips.find(c=>c.id==='broll')!.syncAnchorSec).toBeUndefined()
    expect(projectTimeline(project([singer])).timeline.clips.find(c=>c.id==='singer')!.syncAnchorSec).toBeUndefined()
  })
  it('displays granular LipSync/ComfyUI job stages while keeping standard labels for Flow and terminal scenes',()=>{
    const p={...project([scene()]),approvedRevision:1}
    const base=planPreviewVideos(p,'ltx-2.3-hq-a').scenes[0]
    expect(previewVideoLabel(base)).toBe('Aguardando vídeo')
    expect(previewVideoLabel({...base,status:'queued',comfyJobStatus:'pending'})).toBe('Aguardando no Atlas')
    expect(previewVideoLabel({...base,status:'running',comfyJobStatus:'uploading'})).toBe('Enviando arquivos')
    expect(previewVideoLabel({...base,status:'running',comfyJobStatus:'queued'})).toBe('Na fila do ComfyUI')
    expect(previewVideoLabel({...base,status:'running',comfyJobStatus:'downloading'})).toBe('Baixando vídeo')
    expect(previewVideoLabel({...base,status:'ready',comfyJobStatus:'done'})).toBe('Vídeo pronto')
    expect(previewVideoLabel({...base,engine:'flow',status:'running'})).toBe('Gerando vídeo…')
  })
})
