import { normalizeStageName, type SceneDraft, type PreviewReference, type PreviewScene, type StageLayout, type StageCamera, type StageEntity, type Vec3 } from './contracts'

const sub = (a: Vec3, b: Vec3): Vec3 => ({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z})
const dot = (a: Vec3,b: Vec3) => a.x*b.x+a.y*b.y+a.z*b.z
const cross = (a: Vec3,b: Vec3): Vec3 => ({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x})
const norm = (a: Vec3): Vec3 => { const l=Math.hypot(a.x,a.y,a.z)||1;return {x:a.x/l,y:a.y/l,z:a.z/l} }
export interface ProjectedPoint { x:number;y:number;depth:number }
export function projectPoint(point: Vec3, camera: StageCamera, aspect=16/9): ProjectedPoint|null {
  const forward = norm(sub(camera.target,camera.position))
  let right = norm(cross(forward,{x:0,y:0,z:1}))
  if (Math.hypot(right.x,right.y,right.z)<.01) right={x:1,y:0,z:0}
  const up=norm(cross(right,forward))
  const delta=sub(point,camera.position), depth=dot(delta,forward)
  if(depth<=.05)return null
  const focal=1/Math.tan(camera.fov*Math.PI/360)
  return {x:.5 + dot(delta,right)*focal/(depth*aspect*2),y:.5-dot(delta,up)*focal/(depth*2),depth}
}
export function projectEntities(layout:StageLayout,camera:StageCamera,aspect=16/9) {
  return layout.entities.flatMap(e=>{
    const base=projectPoint(e.position,camera,aspect)
    const top=projectPoint({...e.position,z:e.position.z+e.height},camera,aspect)
    if(!base||!top)return []
    const size=Math.abs(base.y-top.y)
    if(base.x<-.3||base.x>1.3||Math.min(base.y,top.y)>1.3||Math.max(base.y,top.y)<-.3)return []
    return [{entity:e,base,top,size,depth:base.depth}]
  }).sort((a,b)=>b.depth-a.depth)
}
export function defaultStage(id:()=>string, singers: string[], band: {name:string;instrument:string}[]):StageLayout {
  const entities:StageEntity[] = singers.map((name,i)=>({
    id:id(),name:normalizeStageName(name,'Cantor'),kind:'singer',position:{x:Math.min(100,Math.max(-100,(i-(singers.length-1)/2)*2)),y:0,z:0},rotation:180,height:1.75,locked:false,referenceIds:[]
  }))
  const limitedBand=band.slice(0,Math.max(0,78-entities.length))
  limitedBand.forEach((m,i)=>{
    const memberName=String(m.name??'').replace(/[\r\n\t]+/g,' ').trim()
    const instrument=String(m.instrument??'').replace(/[\r\n\t]+/g,' ').trim()
    const rawName=memberName&&instrument?`${memberName} · ${instrument}`:(memberName||instrument||'Músico')
    entities.push({id:id(),name:normalizeStageName(rawName,'Músico'),kind:'musician',position:{x:Math.min(100,Math.max(-100,(i-(limitedBand.length-1)/2)*2.1)),y:3,z:0},rotation:180,height:1.7,locked:false,referenceIds:[]})
  })
  entities.push({id:id(),name:'Microfone',kind:'prop',position:{x:0,y:-.4,z:0},rotation:0,height:1.45,locked:false,referenceIds:[]})
  const cams:StageCamera[]=[
    {id:id(),name:'CAM 01 · Frontal',position:{x:0,y:-7,z:1.7},target:{x:0,y:.5,z:1.3},fov:48,locked:false,photoRefId:null},
    {id:id(),name:'CAM 02 · Esquerda',position:{x:-5,y:-3,z:1.7},target:{x:0,y:1,z:1.3},fov:52,locked:false,photoRefId:null},
    {id:id(),name:'CAM 03 · Direita',position:{x:5,y:-3,z:1.7},target:{x:0,y:1,z:1.3},fov:52,locked:false,photoRefId:null},
    {id:id(),name:'CAM 04 · Reversa',position:{x:0,y:5,z:2.3},target:{x:0,y:-5,z:1.3},fov:60,locked:false,photoRefId:null},
  ]
  return {id:id(),name:'Estúdio / palco',width:12,depth:16,entities,cameras:cams,backdropRefId:null}
}
const isMic=(e:StageEntity)=>e.kind==='prop'&&/microfone/i.test(e.name)
const near=(a:number,b:number)=>Math.abs(a-b)<.05
/** Move o cantor principal e o microfone dele, só quando ainda estão no lugar original e destravados. */
function shiftPrimary(entities:StageEntity[],primary:StageEntity,from:number,to:number,otherMic?:string) {
  if(primary.locked||!near(primary.position.x,from)||!near(primary.position.y,0))return entities
  const mic=entities.find(e=>isMic(e)&&e.id!==otherMic&&!e.locked&&near(e.position.x,from))
  return entities.map(e=>e.id===primary.id||e.id===mic?.id?{...e,position:{...e.position,x:to}}:e)
}
/** Dupla no mapa: o segundo cantor entra ao lado do principal, com microfone próprio. Nome nulo volta ao cantor solo. */
export function stageWithSecondSinger(layout:StageLayout,name:string|null,id:()=>string):StageLayout {
  const [primary,second]=layout.entities.filter(e=>e.kind==='singer')
  if(!primary)return layout
  const secondMic=second&&layout.entities.find(e=>isMic(e)&&e.name===normalizeStageName('Microfone · '+second.name,'Microfone'))
  if(name===null){
    if(!second)return layout
    if(second.locked||secondMic?.locked)throw new Error('Destrave o segundo cantor e o microfone dele no mapa antes de mudar para cantor solo.')
    const entities=layout.entities.filter(e=>e.id!==second.id&&e.id!==secondMic?.id)
    return {...layout,entities:shiftPrimary(entities,primary,-1,0)}
  }
  const singer=normalizeStageName(name,'Cantor'),micName=normalizeStageName('Microfone · '+singer,'Microfone')
  if(second){
    if(normalizeStageName(second.name,'Cantor')===singer)return layout
    if(second.locked||secondMic?.locked)throw new Error('Destrave o segundo cantor e o microfone dele no mapa antes de trocar.')
    // Outra pessoa: mantém o lugar, nunca a identidade.
    return {...layout,entities:layout.entities.map(e=>e.id===second.id?{...e,name:singer,referenceIds:[]}:e.id===secondMic?.id?{...e,name:micName}:e)}
  }
  const entities=shiftPrimary(layout.entities,primary,0,-1)
  const main=entities.find(e=>e.id===primary.id)!
  const x=Math.min(100,main.position.x+2)
  const added:StageEntity={id:id(),name:singer,kind:'singer',position:{...main.position,x},rotation:main.rotation,height:main.height,locked:false,referenceIds:[]}
  const mic:StageEntity={id:id(),name:micName,kind:'prop',position:{x,y:Math.max(-100,main.position.y-.4),z:0},rotation:0,height:1.45,locked:false,referenceIds:[]}
  const at=entities.findIndex(e=>e.id===primary.id)+1
  return {...layout,entities:[...entities.slice(0,at),added,...entities.slice(at),mic]}
}
export const stageColor:Record<StageEntity['kind'],string>={singer:'#62dca0',musician:'#8fc0ff',instrument:'#ffc247',prop:'#bdb2ad',audience:'#b394ff'}

/** One stable color per subject lets the prompt identify each silhouette in the local guide. */
export function guideColor(layout:StageLayout,entity:StageEntity) {
  const palette=['#62dca0','#8fc0ff','#ffc247','#b394ff','#ff9479','#64d6d3','#f9a8d4','#dde58b','#b6a393','#c6cbff','#ffcb9a','#9dd4a6']
  return palette[Math.max(0,layout.entities.findIndex(e=>e.id===entity.id))%palette.length]
}
/** O gerador preenche com gente inventada toda silhueta sem foto: no B-roll só fica no guia quem tem referência anexada. */
export function stageForScene(layout:StageLayout,scene:Pick<PreviewScene,'track'>,attached:Pick<PreviewReference,'id'|'role'>[]):{layout:StageLayout;note:string}{
  if(scene.track!=='broll')return{layout,note:''}
  const has=(e:StageLayout['entities'][number])=>attached.some(r=>e.referenceIds.includes(r.id)||r.role==='camera'||r.role===(e.kind==='singer'?'singer':'band'))
  const entities=layout.entities.filter(e=>e.kind!=='singer'&&e.kind!=='musician'||has(e))
  if(entities.length===layout.entities.length)return{layout,note:''}
  return{layout:{...layout,entities},note:'\nThe singer and band members without an attached photo are NOT in this shot: do not add any singer, musician, stand-in, silhouette or back view of them.'}
}
/** A frente do palco é o Y menor: a câmera que aponta para lá vê o público; as outras veem o fundo do palco. */
export const cameraFacesHouse=(camera:Pick<StageCamera,'position'|'target'>)=>camera.target.y<camera.position.y
/** De perto, os pés de quem se apresenta ficam fora do quadro. */
export function closeOnPerformer(layout:StageLayout,camera:StageCamera,track:PreviewScene['track']):boolean{
  if(track!=='singer'&&track!=='band')return false
  const nearest=projectEntities(layout,camera).filter(p=>p.entity.kind===(track==='singer'?'singer':'musician')).at(-1)
  return !!nearest&&nearest.base.y>1
}
/** As fotos da banda e do cantor podem ter outro lugar ao fundo, que o gerador copia para a cena. Diz qual foto manda no lugar e mantém o elenco no palco. */
export function locationPrompt(track:PreviewScene['track'],houseView:boolean,hasAudience:boolean,facesHouse:boolean,story=false,close=false,angle?:SceneDraft['angle']):string{
  // No clipe com história o cantor sai do cenário principal: a trava de lugar único o prenderia lá.
  if(story&&(track==='singer'||track==='broll'))return '\nSTORY LOCATION: this is a narrative music video, not a concert. The scene happens in the place the shot describes. If that is the place in the attached set photo, match it exactly: same architecture, materials and landscape. If it is another place, it is a real location of the same story and region, with a matching color treatment. Never a concert stage, stage lighting, an audience or a microphone stand. Reference photos of the singer give ONLY face, body and clothing: completely ignore the place, objects and light behind them.'
  const lock='\nLOCATION LOCK: the attached set photo is the one and only location of this whole video. Same building or landscape, floor, backdrop, structure, time of day and light.'
  if(track==='broll')return '\nLOCATION LOCK: this shot happens in the same region, time of day, weather and light as the attached set photo, in that place or in its real surroundings. Do not copy the framing of the photo.'+(hasAudience&&!houseView?' Never show the audience area or empty seats: frame another part of the place.':'')
  // A foto de cenário é do lugar vazio; sem isto as cadeiras saem vazias quando a câmera olha para o público.
  const onStage=close&&!facesHouse&&track!=='audience'&&angle!=='crowd'&&angle!=='edge'
  const crowd=hasAudience&&!onStage?' FULL HOUSE: this is a live show with its audience present. Whenever any part of the audience area IN FRONT OF the stage (never behind the stage or behind the performers) is visible, even dark or out of focus, it is packed with people facing the stage: never empty seats, empty rows or an empty floor. The set photo without people shows only the place, not the attendance.':''
  const identity=' Reference photos of the singer, the band and the microphone give ONLY faces, bodies, clothing and instruments: completely ignore the place, landscape, buildings, vehicles, people and light behind them, even when they show a different stage.'
  const unseen=' If the set photo is an interior, every direction of the camera shows that same interior: no sky, daylight, mountains, field, grass, fence or open-air stage. If it is outdoors, keep that same landscape. Any part of the place the photos do not show stays dark and out of focus, never a different place.'
  const house=houseView&&track==='audience'?' The attached audience photo gives only the look of the hall and its light: do not copy its camera position on the stage.':houseView?' The attached photo looking out to the audience shows the opposite side of this same place: use it only for what is in front of the stage, never behind the performers when the camera faces the stage.':''
  const cast=track==='audience'
    ?' CROWD SHOT: the camera is down inside the audience area, at eye level among the people, not on the stage. The featured people are part of the crowd: behind the barricade, shoulder to shoulder with their neighbors, partly overlapped by them, with the same body scale as everyone at that distance and only their immediate neighbors sharp. Nobody stands alone, on the stage or in the gap between barricade and stage, and nobody is larger than the people beside them. Keep the stage floor and monitors out of frame. Candid documentary realism: ordinary people of varied ages, natural skin and gestures, nobody posing for the camera. If the singer or band is visible, they are up on the stage.'
    :angle==='edge'?' The singer is at the front edge of the stage, still ON the stage floor, never on the ground or among the audience; every band member stays well inside the stage, next to their own equipment.'
    :' If the set has a stage, the singer and every band member stand ON the stage floor, well inside its edges, next to their own equipment: never on the ground, beside or in front of the stage, or among the audience.'
  // Sem dizer o lado, o gerador põe a plateia atrás dos músicos, como se tocassem de costas para ela.
  const view=angle==='crowd'?'SHOW SHOT: the camera is down in the audience, close to the stage and looking up at the performer. Only soft dark hands and phones, seen from behind, rise along the bottom edge between the camera and the stage; behind the performer and band there is ONLY the solid rear stage backdrop, equipment and lights, NEVER any crowd, seats or stadium tiers behind their backs. The attached full-stage photo gives the place and the people, not the distance.'
    :angle==='edge'?'SHOW SHOT: the camera is beside the performer at the front edge of the stage. The first row appears only in one lower corner, on the ground in front of the stage, below the performer; behind the performer and band there is ONLY the solid rear stage backdrop, equipment and lights, NEVER any crowd, seats or stadium tiers behind their backs.':''
  const side=track==='audience'||!hasAudience?'':' AUDIENCE SIDE (MANDATORY STAGE GEOMETRY): the singer and every band member ALWAYS perform facing the audience, which is strictly in front of the stage — NEVER place the singer or any band member with their backs turned to the audience. '+(facesHouse
    ?angle==='turned'?'This camera is strictly behind the singer\'s back looking out past one shoulder: the singer\'s torso and every band member still face AWAY from this camera toward the audience in front of them, only the head turned back over one shoulder so the singing face is visible, and the crowd beyond faces the camera. NEVER turn the singer\'s chest or any band member to face the camera with their backs to the crowd.':'This camera is behind the performers looking out: they are seen from behind facing toward the audience in front of them, and the crowd beyond them faces the camera. NEVER turn any performer to face the camera with their back to the crowd.'
    :'This camera looks toward the stage from the front: behind the singer and behind every band member there is ONLY the solid back of the stage, rear stage backdrop, curtains, backline equipment and lighting, never any crowd, seats or balcony behind them (ZERO audience, spectators, bleachers or stadium stands behind their backs). If any attached reference photo happens to show seats, stands or crowd behind the performers, IGNORE that error and show only the dark out-of-focus rear stage backdrop and lighting behind them. '+(onStage
      // As fotos de palco têm cabeças do público embaixo; no close elas saíam entre o cantor e a banda, com ele no meio da plateia.
      ?'CLOSE SHOT: the camera is up on the stage with the performer, and the whole audience is behind the camera, completely out of frame: no spectators, heads, shoulders, raised hands, phones, barricade, seats, bleachers or stadium stands anywhere in the image. From the performer back to the rest of the band there is only the same continuous stage floor, dark backline equipment, solid rear stage backdrop and out-of-focus stage lighting. The attached full-stage photo was taken from the audience: never copy the heads and barricade at the bottom of it.'
      :view||'If the crowd appears, it is strictly in the foreground between the camera and the stage, seen from behind — NEVER behind the singer or band.'))
  return lock+identity+unseen+house+crowd+side+cast
}
/** Quem está atrás do cantor também tem rosto: a prancha da banda vai junto e o texto proíbe músico inventado. */
export function bandPrompt(layout:StageLayout):string{
  const names=layout.entities.filter(e=>e.kind==='musician').map(e=>e.name)
  if(!names.length)return ''
  return `\nBAND LOCK: the attached band sheet shows the only musicians of this video: ${names.join('; ')}. Any musician visible in the frame, even small, partly hidden or out of focus in the background, is one of these exact people, with the same face, skin tone, hair, beard, hat or cap, clothing and instrument as in the sheet, at their own position on the stage. Never invent, replace, duplicate or add a musician, and never swap instruments between them. Do not reproduce the sheet itself, its panels, names or plain background. If the shot does not call for the band, keep them out of the frame.`
}
/** Onde o palco acaba: três metros à frente de quem está mais perto do público, sem passar do público marcado no mapa. */
function stageFrontEdge(layout:StageLayout):number{
  const cast=Math.min(...layout.entities.filter(e=>e.kind!=='audience').map(e=>e.position.y),0)
  const crowd=layout.entities.filter(e=>e.kind==='audience'&&e.position.y<cast).map(e=>e.position.y)
  return crowd.length?Math.max(cast-3,(cast+Math.max(...crowd))/2):cast-3
}
export function spatialPrompt(layout:StageLayout,camera:StageCamera) {
  const positions=layout.entities.map(e=>`${e.name} at world position X=${e.position.x.toFixed(2)}, Y=${e.position.y.toFixed(2)}, height=${e.position.z.toFixed(2)}, orientation=${e.rotation} degrees`).join('; ')
  const visible=projectEntities(layout,camera).map(p=>`${p.entity.name}: guide silhouette ${guideColor(layout,p.entity)}, screen horizontal ${Math.round(p.base.x*100)}% from left, ground contact at ${Math.round(p.base.y*100)}% from top, depth ${p.depth.toFixed(1)}m`).join('; ')
  return `Spatial layout reference: fixed set coordinates in meters, X left/right from the center of the stage, Y growing toward the rear of the stage. The front edge of the stage is at Y=${stageFrontEdge(layout).toFixed(2)}: everyone listed here is behind that edge, up on the stage floor, except the audience, which is always beyond it. ${positions}. Camera ${camera.name}: X=${camera.position.x.toFixed(2)}, Y=${camera.position.y.toFixed(2)}, height=${camera.position.z.toFixed(2)}, looking toward (${camera.target.x},${camera.target.y},${camera.target.z}), vertical FOV ${camera.fov} degrees. Visible projection: ${visible||'environment only'}. The guide's colors identify subjects only, never clothing or lighting. Subjects outside the camera view stay in their real world positions, not moved into frame. Preserve physical positions, identities and scenery from references. Render one photographic shot from the selected camera; do not reproduce guide markers, diagrams, writing, borders or collage.`
}
