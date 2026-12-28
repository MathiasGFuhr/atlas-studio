import { randomUUID } from 'node:crypto'
import { resolvePreviewVideoEngine, stageDetailCameraName, type PreviewAutomaticConfig, type PreviewCaption, type PreviewProject, type PreviewReferenceJob, type SceneDraft, type StageLayout } from '../../../shared/atlasPreview/contracts'
import { captionsInRange, filterHallucinatedPreviewCaptions, isCutActivelySung } from '../../../shared/atlasPreview/captions'
import { visibleSpan } from '../../../shared/atlasPreview/timeline'
import { voiceAt, voiceTakes, type PreviewVoice, type PreviewVoiceTake, type PreviewVoiceTurn } from '../../../shared/atlasPreview/voices'
import type { FlowMusicPlan } from '../../../shared/flowMusic'
import { LIVE_DIRECTOR_CREATIVE_REPERTOIRE,pickVariedConcertIdeaForSegment } from '../../../shared/liveDirector/creativeRepertoire'
import { analyzeMusicalStructure } from '../neural/NeuralCinematographyPlanner'
import type { LiveDirectorArtistCast } from '../../../shared/liveDirector/contracts'

const setting = {show:'cinematic live concert',studio:'professional recording studio session',acoustic:'intimate acoustic performance',clip:'cinematic music performance set'}
/** A ideia aprovada pelo usuário manda no visual; campos vazios não entram no prompt. */
const line=(label:string,text:string|undefined)=>text?.trim()?` ${label}: ${text.trim().replace(/[.\s]+$/,'')}.`:''
const conceptWorld=(c:PreviewAutomaticConfig)=>c.concept?` APPROVED CLIP IDEA, follow it faithfully:${line('Set and scenery',c.concept.scenery)}${line('Lighting',c.concept.lighting)}${line('Color palette',c.concept.palette)}${line('Mood',c.concept.mood)}`:''
const MAX_CROWD_SINGING=3
/** Tomada mais longa do cantor sem cobertura (s). Fica bem dentro da faixa recomendada do LTX-2.3 (6 a 18 s). */
export const MAX_SINGER_TAKE=12
const short = (s:string) => s.trim().slice(0,160).trimEnd() || 'Cena'
export function referencePlan(c:PreviewAutomaticConfig,l:StageLayout,main:LiveDirectorArtistCast|null,second:LiveDirectorArtistCast|null,identity:{main:string;second?:string;band?:string;stage?:string;microphone?:string}):PreviewReferenceJob[]{
  const jobs:PreviewReferenceJob[]=[]
  const world = `One original ${setting[c.presentation]}. ${c.audience?'Audience facing the stage, physically beyond the front edge.':'Private performance with NO audience, no concert crowd.'} Creative brief: ${c.brief||main?.musicalStyleNotes||'Choose refined contemporary cinematography matching the artist profile.'}${conceptWorld(c)} Preserve the same world, time of day, set materials, lighting and outfit throughout.`
  const add=(key:string,title:string,role:PreviewReferenceJob['role'],prompt:string,dependencies:string[]=[],sourceIds:string[]=[],cameraId?:string)=>jobs.push({key,title,role,prompt:prompt.slice(0,8000),dependencies,sourceIds,cameraId,status:'waiting'})
  const singer=(key:string,cast:LiveDirectorArtistCast|null,source:string,name:string,wardrobe?:string)=>add(key,'Look · '+name,'singer',
    `Professional photorealistic CHARACTER SHEET for ${name}, using the attached official identity as immutable facial and body reference. ${cast?.immutableTraits??''} ${cast?.distinctiveMarks??''}. Create a new complete performance outfit suited to ${world}${line('Approved outfit for this performer, reproduce exactly',wardrobe)} Wardrobe notes: ${cast?.wardrobeNotes??''}. One clean organized reference board, neutral background, identical person in every panel: full-body front, three-quarter, profile and rear; matched head close-ups front, three-quarter left and right, profile; large hero portrait and detail panels for garment, footwear, accessories and distinctive marks. Do not change age, anatomy, facial identity or clothing between angles. No extra performers.`,[],[source])
  const singers=l.entities.filter(e=>e.kind==='singer')
  singer('singer',main,identity.main,singers[0].name,c.concept?.wardrobeSinger)
  if(second&&identity.second){singer('singer2',second,identity.second,singers[1].name,c.concept?.wardrobeSecond);add('duo','Dupla · looks reunidos','singer','Clean single full-body reference photo of BOTH exact performers from the two approved-source look sheets, standing side by side with their own distinct faces, outfits and proportions. Neutral background, no extra people, no swapping faces or garments.',['singer','singer2'])}
  if(c.withBand)add('band','BandSheet · figurino e instrumentos','band',
    `Photorealistic BAND SHEET on clean neutral white background: a single full-length lineup of the exact musicians from the official attached sheet, excluding the lead singer(s). ${main?.bandMembers.map(m=>m.name+' — '+m.instrument+' '+(m.appearanceNotes??'')).join('; ')}. ${world}${line('Approved band outfits, reproduce exactly',c.concept?.wardrobeBand)} Give them coherent but individually distinctive stage looks. Include individual aligned facial portraits below the full-body lineup, with each musician's exact instrument, finish, clothing, hair, accessories. Every panel preserves each individual's identity and guitar/bass/drum equipment. No extra musicians. BACKGROUND: plain seamless light grey studio backdrop in every panel, including the portraits. Remove any place shown in the attached sheet: no landscape, sky, building, stage, vehicle or crowd.`,[],identity.band?[identity.band]:[])
  add('microphone','Microfone e pedestal','object',`Clean photorealistic equipment reference sheet for the ${c.formation==='duo'?'two distinct assigned vocal microphones and their stands':'lead vocalist microphone and its stand'}. ${main?.officialEquipmentNotes??''} ${world}${line('Approved objects and props',c.concept?.props)} Front and side product views, tight grille/handle detail, show full stand and mount. No people, no decorative text. Consistent design and exact number of microphones.`,[],identity.microphone?[identity.microphone]:[])
  add('stage','Palco / cenário vazio','stage',`Wide frontal establishing photograph of the EMPTY physical stage/set. ${world}${line('Approved objects and props',c.concept?.props)} No performers, no crowd on the stage. Design the set, architecture, backdrops, floor, instruments and monitors according to the registered stage positions; place the exact microphone(s) and stands at their assigned locations. The resulting photo establishes the master look. No sheet, no collage. If a specific existing set reference is attached, preserve its design and geometry.`,['microphone'],identity.stage?[identity.stage]:[])
  if(c.audience)add('audience','Plateia · vista do palco','stage',`Reverse wide photograph from the stage front looking OUT into the audience of the exact location in the stage reference. ${world}${line('Approved audience direction',c.concept?.audience)} Preserve venue geometry, barrier/aisles, light and surrounding landscape or architecture; audience faces and bodies oriented toward stage and camera, no musicians in view, no backs to the stage. One realistic photographic shot.`,['stage'])
  const group=c.formation==='duo'?'duo':'singer'
  add('front','Palco completo · frontal','camera',`Master wide frontal photograph with entire exact cast and equipment in the same physical set. ${world} Use the attached look and stage reference(s); keep every person and their instrument at the assigned spatial guide coordinate. If the set has a stage, everyone stands on the stage floor, well inside its edges, never on the ground or among the audience. Show full bodies, actual stage footprint and clear relative positions. The only changes from the empty set are insertion of the exact performers. Natural lighting and anatomy. No text or board.`,[group,...(c.withBand?['band']:[]),'stage'],[],l.cameras[0].id)
  add('rear','Palco completo · reversa','camera',`Reverse photograph from behind the same performers, looking toward the front of the same set. ${world} Rotate camera, never rotate or rearrange the band: left/right naturally reverse with viewpoint. Same faces when visible, same garments, instruments, stands and spacing. Show the performers' backs naturally. No extra performers.`,['front','stage',...(c.audience?['audience']:[])],[],l.cameras[Math.min(3,l.cameras.length-1)].id)
  for(const [key,title,index] of [['left','Palco completo · lateral esquerda',1],['right','Palco completo · lateral direita',2]] as const)add(key,title,'camera',`Oblique wide photograph from the ${key} side of the exact same performance. ${world} Keep every singer, musician, microphone, prop and instrument at their assigned coordinate. Perspective and occlusion change naturally, not their placements. Use frontal master and stage reference. One still frame, no collage.`,['front','stage'],[],l.cameras[Math.min(index,l.cameras.length-1)].id)
  return jobs
}

/** O que o Atlas decide de cada cena (tempo, canto, referências, câmera do mapa); o plano vem da IA. */
export interface AutomaticSceneSpec {
  track:SceneDraft['track'];title:string;start:number;end:number;shot:string;cameraId:string;keys:string[];motion:string;section:string;lyric:string;singing:boolean
  /** Faixas que a IA pode escolher aqui sem quebrar a montagem. */
  choices:SceneDraft['track'][]
  /** Cobre a troca entre dois cortes. */
  overlay:boolean
  /** Quem canta, quando a dupla tem a lista confirmada. */
  voice?:PreviewVoice
  written?:boolean
  /** Primeira cena sem canto: mostra o artista e prende o espectador. É o único B-roll com o elenco. */
  opening?:boolean
}
export interface AutomaticScene {draft:SceneDraft;keys:string[];spec:AutomaticSceneSpec}
export interface WrittenScene {track:SceneDraft['track'];title:string;shot:string;motion:string;musician:string}
export interface SceneWriterInput {project:PreviewProject;scenes:AutomaticScene[];config:PreviewAutomaticConfig;layout:StageLayout;/** Há IA conectada e a escrita vai começar: as imagens do visual já podem ser enviadas. */onStart?:()=>void;onProgress?:(written:number)=>void}
export interface SceneWriterResult {scenes:AutomaticScene[];provider:string;written:number;memories:number}

const closeCamera=(layout:StageLayout,name:string)=>layout.cameras.find(c=>c.name===stageDetailCameraName(name))?.id
const audienceCamera=(layout:StageLayout)=>layout.cameras.find(c=>c.name==='Plateia · contra-plano')?.id??layout.cameras[Math.min(3,layout.cameras.length-1)].id
const singerNames=(layout:StageLayout)=>layout.entities.filter(e=>e.kind==='singer').map(e=>e.name)
/** Nome de quem canta e de quem espera; null quando cantam juntos ou não há lista. */
function soloVoice(voice:PreviewVoice|undefined,layout:StageLayout):{name:string;other:string}|null{
  const [first,second]=singerNames(layout)
  if(!second||!voice||voice==='both')return null
  return voice==='primary'?{name:first,other:second}:{name:second,other:first}
}
const soloCue=(solo:{name:string;other:string})=>`Only ${solo.name} sings, at their own assigned microphone; ${solo.other} is out of frame or softly out of focus with mouth closed`
/** Divide o corte cantado onde a voz muda, no meio da pausa, sem deixar pedaço menor que 1 s. */
export function splitCutsByVoice<C extends {editStartSec:number;editEndSec:number}>(cuts:C[],takes:PreviewVoiceTake[],isSung:(cut:C,index:number)=>boolean):C[]{
  const changes=takes.slice(1).flatMap((take,i)=>take.voice===takes[i].voice?[]:[Math.round((takes[i].end+take.start)*50)/100])
  return cuts.flatMap((cut,index)=>{
    if(!isSung(cut,index))return [cut]
    const points=[cut.editStartSec]
    for(const at of changes)if(at-points.at(-1)!>=1&&cut.editEndSec-at>=1)points.push(at)
    return points.map((start,i)=>({...cut,editStartSec:start,editEndSec:points[i+1]??cut.editEndSec}))
  })
}
const audienceCue=(singing:boolean)=>singing
  ? 'open mouths naturally singing along with the chorus'
  : 'listening intently, applauding, raising hands or smiling emotionally to the music, closed mouths and NO singing'

/** As regras fixas entram por cima de qualquer texto, da IA ou do Atlas. */
function composeScene(spec:AutomaticSceneSpec,config:PreviewAutomaticConfig,layout:StageLayout):AutomaticScene{
    const {track,title,start,end,shot,motion,section,lyric,singing}=spec
    const vocalRule=track==='singer'
      ? 'Close-up LipSync framing (chest/shoulders up, face and mouth large and sharply readable at the microphone; never a distant wide shot).'
      : singing
      ? 'AUDIENCE SINGING SHOT: the crowd sings along with open mouths; DO NOT depict the lead singer at a vocal microphone and no oversized floating props.'
      : spec.opening
      ? `STRICT NON-VOCAL SHOT: DO NOT depict the lead singer singing or speaking at a vocal microphone in this frame; lips closed and no oversized floating props. OPENING HOOK: this is the very first image of the video and must be its most striking frame, one that makes the viewer stay. ${singerNames(layout).join(' and ')} physically present as the clear subject, with the exact face and outfit of the attached references. Strong depth, bold contrast of light, a decisive moment already happening. Never an empty stage, never instruments without their players.`
      : track==='broll'
      ? 'STRICT NON-VOCAL SHOT: DO NOT depict the lead singer singing or speaking at a vocal microphone in this frame; no singing lips and no oversized floating props. EMPTY FRAME: absolutely no people, no musicians, no hands, no silhouettes, no figures seen from behind.'
      : 'STRICT NON-VOCAL SHOT: DO NOT depict the lead singer singing or speaking at a vocal microphone in this frame; no singing lips and no oversized floating props.'
    const solo=track==='singer'?soloVoice(spec.voice,layout):null
    const mid=(start+end)/2
    const moment=config.concept?.moments.find(m=>mid>=m.start&&mid<m.end)
    const direction=config.concept?`${conceptWorld(config)}${spec.written?'':line('Camera language',config.concept.camera)}${line('Direction for this moment, only where compatible with the framing rule above',moment&&!spec.written?[moment.title,moment.idea].filter(Boolean).join(' - '):'')}`:''
    const imagePrompt=`Photorealistic cinematic single music-video frame, ${setting[config.presentation]}. ${shot}. ${vocalRule} Musical section: ${section}. ${lyric&&track==='singer'?'Emotional context of the exact sung lyric: '+lyric.slice(0,260)+'. ':''} ${config.brief}.${direction} ${track==='broll'&&!spec.opening?'Match the attached set photo in materials, colors, light and design; it is a style reference only: do not repeat its framing and do not show the full stage.':'Match the attached generated project-specific visual references exactly: identities, wardrobe, equipment, light, set geometry, fixed world positions.'} ${config.audience&&track==='broll'&&!spec.opening?'No audience in frame.':config.audience?'Audience only where the camera can physically see it; all audience faces orient toward the stage.':'No audience anywhere.'} Do not include captions, sheet panels, logos, diagrams or invented musicians.`.slice(0,8000)
    const draft:SceneDraft={track,title:short(title),start,end,imagePrompt,videoPrompt:`${motion}.${track==='singer'||spec.written?'':line('Camera language',config.concept?.camera)} ${track==='broll'&&!spec.opening?'Nobody enters the frame at any moment. Keep the composition of the frame.':'Preserve the exact position, identity and appearance in the frame.'} ${track==='singer'?'Sing or speak precisely in sync with the original audio; keep mouth clearly visible.'+(solo?` Only ${solo.name} sings; anyone else in the frame keeps the mouth closed.`:''):singing?'The crowd sings along naturally with the vocals.':'Pure non-vocal instrumental or reaction cutaway; no singing, no vocal lip movement.'}`,engine:resolvePreviewVideoEngine({track,singing}),...(track==='audience'?{singing}:{}),...(track==='singer'&&spec.voice?{voice:spec.voice}:{}),layoutId:layout.id,cameraId:spec.cameraId,referenceIds:[],motion:[{start:0,end:end-start,camera:motion.slice(0,200),action:shot.slice(0,1000)}],locked:false}
    return {draft,keys:[...new Set(spec.keys)].slice(0,3),spec}
}

/** Aceita o nome com ou sem o instrumento que o mapa guarda junto ("Zé · Violão"). */
export function findMusician(names:readonly string[],wanted:string):string|undefined{
  const key=(v:string)=>v.toLowerCase().split(/[·(—-]/)[0].trim()
  return names.find(n=>n.toLowerCase()===wanted.trim().toLowerCase())??(key(wanted)?names.find(n=>key(n)===key(wanted)):undefined)
}

/** Troca o plano fixo pelo que a IA escreveu, mantendo tempo, canto, referências e enquadramento obrigatório. */
export function directAutomaticScene(scene:AutomaticScene,written:WrittenScene,config:PreviewAutomaticConfig,layout:StageLayout):AutomaticScene{
  const base=scene.spec,{track}=written
  const singers=singerNames(layout),solo=soloVoice(base.voice,layout)
  const musicians=layout.entities.filter(e=>e.kind==='musician')
  const next:AutomaticSceneSpec={...base,track,title:written.title,shot:written.shot,motion:written.motion,written:true}
  if(track==='singer'&&solo)next.shot+=`. ${solo.name}, face and mouth large and clearly visible. ${soloCue(solo)}`
  else if(track==='singer')next.shot+=`. ${singers.join(' and ')}, ${singers.length>1?'both at their assigned microphones, both faces and mouths':'face and mouth'} large and clearly visible at the exact microphone`
  if(track==='band'){
    const name=findMusician(musicians.map(e=>e.name),written.musician)
    const m=musicians.find(e=>e.name===name)
    if(!m)throw new Error('Músico fora do mapa.')
    next.shot+=`. Focused strictly on ${m.name} playing their exact instrument at the assigned position, excluding the lead singer from the frame`
    next.cameraId=closeCamera(layout,m.name)??base.cameraId;next.keys=['band','stage']
  }
  if(track==='audience'){next.shot+=`. Actual audience from the reference, facing stage; ${audienceCue(base.singing)}`;next.cameraId=audienceCamera(layout);next.keys=['audience','stage']}
  if(track==='broll'&&!base.opening)next.keys=['stage']
  return composeScene(next,config,layout)
}

/** Esqueleto da montagem: tempo, faixa, canto e referências. O texto fixo serve só de proteção se a IA não entregar uma cena. */
export function automaticScenes(p:PreviewProject,plan:FlowMusicPlan,config:PreviewAutomaticConfig,layout:StageLayout,captionsInput?:PreviewCaption[],turns?:PreviewVoiceTurn[]):AutomaticScene[]{
  const singers=layout.entities.filter(e=>e.kind==='singer')
  const musicians=layout.entities.filter(e=>e.kind==='musician')
  if(!plan.cuts.length||Math.abs(plan.durationSec-p.duration)>.3)throw new Error('A análise musical não corresponde ao áudio do Preview.')
  const cleanCaptions=filterHallucinatedPreviewCaptions(captionsInput??plan.captions??p.captions??[],p.duration)
  const takes=config.formation==='duo'&&singers.length>1&&turns?.length?voiceTakes(turns):[]
  // O canto é decidido no corte inteiro: o pedaço da resposta do outro cantor pode não ter legenda.
  const heard=plan.cuts.map((c,i)=>({...c,sung:isCutActivelySung(c,plan.cuts,i,cleanCaptions)}))
  const cuts=takes.length?splitCutsByVoice(heard,takes,c=>c.sung).map((c,i)=>({...c,sceneNumber:i+1})):heard
  const segments=analyzeMusicalStructure({cuts:cuts.map(c=>{const sung=c.sung;return{sceneNumber:c.sceneNumber,startSec:c.editStartSec,endSec:c.editEndSec,requiresLipSync:sung,intervalClass:sung?c.intervalClass:'instrumental',lyricText:sung?(c.editorialLyricExcerpt??''):'',sectionLabel:c.section??c.label}}),durationSec:p.duration,bpm:plan.bpm,bandInstruments:musicians.map(m=>m.name)})
  const result:AutomaticScene[]=[]
  const used=new Set<string>()
  const seed=[...p.id].reduce((n,v)=>n+v.charCodeAt(0),0)
  const group=config.formation==='duo'?'duo':'singer'
  const camera=(n:number)=>layout.cameras[Math.min(n,layout.cameras.length-1)]
  const photo=(n:number)=>['front','left','right','rear'][Math.min(n,3)]
  const closeCam=(entityId:string)=>{
    const entity=layout.entities.find(e=>e.id===entityId)
    return entity?closeCamera(layout,entity.name):undefined
  }
  const audienceCam=audienceCamera(layout)
  // Planos de abertura e detalhe sem cantor cantando (evita microfone gigante flutuante e evita cantor no microfone durante instrumental).
  // B-roll é o show e o lugar. Cantor, banda e plateia já têm faixa própria e aqui sairiam com outro rosto.
  type Insert={title:string;shot:string;motion:string}
  const place:Insert={title:'O lugar do show',shot:'Wide establishing view of the place where this performance happens, seen from outside and far away at the same time of day as the set photo: if it is an indoor venue, its facade with light spilling from the doors; if it is outdoors, the surrounding landscape and sky with the lit structure small in the distance',motion:'Slow aerial-style drift toward the place'}
  const lights:Insert={title:'Luzes na névoa',shot:'Low upward view of the light sources of this set glowing through thin haze, only fixtures and beams in frame',motion:'Lights swell gradually while haze drifts slowly through the beams'}
  const floor:Insert={title:'Luz rasante no piso',shot:'Extreme low-angle macro along the floor of this set, warm light raking across the surface texture, background dissolved into soft bokeh',motion:'Slow lateral slider move at floor height with a gentle light change'}
  const dust:Insert={title:'Partículas na contraluz',shot:'Close view of dust and haze particles floating through one hard backlight beam against a dark background',motion:'Particles drift slowly through the beam, camera locked'}
  const material:Insert={title:'Textura do cenário',shot:'Tight 85mm detail of the scenery material of this set, light grazing its surface and slowly revealing relief and color',motion:'Light slides slowly across the material, camera drifting sideways'}
  const desk:Insert={title:'Mesa de som acesa',shot:'Tight macro of an unattended mixing console in the dark, faders in soft focus and level meters glowing in the color palette of the set',motion:'Meters pulse with the music, slow push-in'}
  const backstage:Insert={title:'Bastidor vazio',shot:'Deserted backstage passage with flight cases and coiled cables, colored light from the set leaking in through a gap at the end',motion:'Slow forward dolly toward the light'}
  const surroundings:Insert={title:'Entorno do cenário',shot:'Quiet detail of the surroundings of this set: architecture, window, foliage or sky, whichever truly belongs to the location in the set photo, in the same light',motion:'Gentle drift with natural movement of air and light'}
  const inserts:Insert[]={show:[place,lights,backstage,floor,desk,dust],studio:[desk,lights,material,dust,surroundings],acoustic:[surroundings,dust,material,place,lights],clip:[place,surroundings,lights,material,dust,floor]}[config.presentation]
  // A abertura decide se o espectador fica: é o artista em cena, com as fotos do elenco, e nunca o lugar vazio.
  const stars=singers.map(s=>s.name).join(' and '),many=singers.length>1
  const behind=config.withBand&&musicians.length?', the band already playing at their positions behind':''
  const hooks:Insert[]=[
    {title:'O olhar antes da primeira nota',shot:`Low-angle 35mm hero frame close to ${stars}, ${many?'heads':'head'} just lifting and eyes meeting the lens, a hard backlight carving the outline against deep shadow${behind}`,motion:'Slow push-in from low angle while the backlight swells'},
    {title:'A entrada',shot:`Three-quarter front 50mm frame of ${stars} striding forward out of the backlight toward the camera, clothing in motion, sharp foreground and glowing depth${behind}`,motion:'Camera glides backward ahead of the walk as the light opens'},
    {title:'O instante antes da voz',shot:`Dramatic 40mm waist-up frame of ${stars} standing still in one narrow blade of light, breathing in, intense closed-mouth expression, darkness breaking into color around${behind}`,motion:'Slow arc around the subject as the lights ignite'},
  ]
  let insertCount=seed
  const addInsert=(prefix:string,start:number,end:number,camId:string,section:string,choices:SceneDraft['track'][]=['broll'],overlay=false)=>{
    const v=inserts[insertCount++%inserts.length]
    add('broll',prefix+v.title,start,end,v.shot,camId,['stage'],v.motion,section,'',false,choices,overlay)
  }
  let cursor=0
  const add=(track:SceneDraft['track'],title:string,start:number,end:number,shot:string,cameraId:string,keys:string[],motion:string,section:string,lyric:string,singing=false,choices:SceneDraft['track'][]=[track],overlay=false,voice?:PreviewVoice,opening=false)=>{
    if(end-start<.05)return
    result.push(composeScene({track,title,start,end,shot,cameraId,keys,motion,section,lyric,singing,choices,overlay,...(voice?{voice}:{}),...(opening?{opening}:{})},config,layout))
  }
  const baseScene:(AutomaticScene|undefined)[]=[]
  const baseMeta:{track:SceneDraft['track'];start:number;end:number;vocal:boolean;section:string;lyric:string;seg:typeof segments[number];cutIndex:number;voice?:PreviewVoice}[]=[]
  for(let i=0;i<cuts.length;i++){
    const cut=cuts[i],seg=segments[i]
    // Keep exact cut boundaries except harmless duration/rounding discrepancies.
    if(Math.abs(cut.editStartSec-cursor)>.3)throw new Error('Os cortes não cobrem a música continuamente.')
    const start=cursor,end=i===cuts.length-1?p.duration:Math.min(p.duration,cut.editEndSec)
    if(end-start<.05)throw new Error('Corte musical inválido.')
    cursor=end
    const n=(seed+i)%3
    const vocal=cut.sung
    const section=vocal?(seg?.labelPt??cut.section??cut.label):(i===0?'Abertura instrumental':seg?.labelPt??'Trecho instrumental')
    const matchedLyrics=captionsInRange(cleanCaptions,start,end).map(c=>c.text).join(' ').trim()
    const lyric=vocal?(matchedLyrics||cut.editorialLyricExcerpt||''):''
    const voice=vocal&&takes.length?voiceAt(takes,start,end):undefined
    let baseTrack:SceneDraft['track']
    if(vocal){
      baseTrack='singer'
      const solo=soloVoice(voice,layout),duo=singers.length>1&&!solo,who=solo?.name??singers[0].name
      const shot=duo
        ? `Intimate cinematic medium-close two-shot (chest-up, 75mm-85mm) of ${singers.map(s=>s.name).join(' and ')}, both remaining at their assigned microphones; show both faces and mouths large and clearly readable, no invented attribution of which voice sings`
        : `Expressive ${['70mm chest-up close-up','85mm face close-up','three-quarter 75mm close portrait'][n]} of ${who}, face and mouth large and clearly visible at their exact microphone${solo?'. '+soloCue(solo):''}`
      add('singer',section+' · '+(duo?'Dupla':solo?solo.name:'Voz'),start,end,shot,duo?camera(n).id:closeCamera(layout,who)??camera(n).id,[solo?voice==='secondary'?'singer2':'singer':group,photo(n),'microphone'],['Slow dolly-in','Subtle lateral slide','Gentle camera hold'][n],section,lyric,false,undefined,false,voice)
    }else if(i===0){
      baseTrack='broll'
      const hook=hooks[seed%hooks.length]
      add('broll','Abertura · '+hook.title,start,end,hook.shot,camera(0).id,[group,'front','stage'],hook.motion,section,'',false,['broll'],false,undefined,true)
    }else if(!config.withBand||!musicians.length){
      baseTrack='broll'
      // Nunca anexar photo(n) (com cantor no microfone) nem prancha solta de microfone em B-roll instrumental.
      addInsert(section+' · ',start,end,camera(n).id,section)
    }else{
      baseTrack='band'
      // Select only registered performers, with section-specific prioritization.
      const match=seg?.trigger==='drum_fill'?musicians.find(m=>/bater|drum/i.test(m.name)):['solo','riff'].includes(seg?.trigger??'')?musicians.find(m=>/guit|viol|guitar/i.test(m.name)):undefined
      const m=match??musicians[(seed+i)%musicians.length]
      // Usa apenas BandSheet + cenário vazio para focar no músico/instrumento sem puxar o cantor cantando.
      add('band',section+' · '+m.name,start,end,`Cinematic ${['low-angle 50mm','three-quarter front 65mm','tight 85mm instrument-and-face'][n]} performance shot focused strictly on ${m.name} playing their exact instrument at the assigned position, excluding the lead singer from the frame`,closeCam(m.id)??camera(n).id,['band','stage'],['Low lateral tracking','Slow push toward instrument','Subtle rack focus'][n],section,'',false,['band','broll'])
    }
    baseScene.push(result.at(-1))
    baseMeta.push({track:baseTrack,start,end,vocal,section,lyric,seg,cutIndex:i,voice})
  }

  // Passada 2: cenas de cobertura (Plateia / Banda / B-roll) posicionadas ENTRE a troca das cenas de LipSync
  // (cobrindo a emenda entre dois cortes consecutivos do cantor, evitando cortes secos entre takes de IA).
  const round2=(v:number)=>Math.round(v*100)/100
  const canPlaceOn=(track:SceneDraft['track'],a:number,b:number)=>!result.some(r=>r.draft.track===track&&r.draft.start<b-.001&&r.draft.end>a+.001)
  let lastOverlayEnd=0
  let lastOverlayTrack:SceneDraft['track']|null=null
  let vocalBridgeCount=0
  let instrumentalBridgeCount=0
  let audiencePlaced=0

  // O público canta junto poucas vezes: uma por refrão, a partir do segundo (o primeiro apresenta a letra), no máximo três na música.
  const chorusOf:number[]=[]
  let choruses=0
  baseMeta.forEach((b,i)=>{
    const chorus=b.vocal&&['chorus','climax'].includes(b.seg?.trigger??'')
    if(chorus&&!(i>0&&chorusOf[i-1]>=0))choruses++
    chorusOf.push(chorus?choruses-1:-1)
  })
  const firstSung=Math.max(choruses>1?1:0,choruses-MAX_CROWD_SINGING)
  const sungChoruses=new Set<number>()
  const crowdMaySing=(i:number)=>chorusOf[i]>=firstSung&&!sungChoruses.has(chorusOf[i])

  const placeBridge=(left:typeof baseMeta[number],right:typeof baseMeta[number],preferredTracks:SceneDraft['track'][],allowAudienceSinging:boolean)=>{
    const seam=left.end
    const leftDur=left.end-left.start
    const rightDur=right.end-right.start
    const halfBefore=Math.min(1.65,Math.max(.55,leftDur*.36))
    const halfAfter=Math.min(1.65,Math.max(.55,rightDur*.36))
    let a=round2(Math.max(0,seam-halfBefore))
    let b=round2(Math.min(p.duration,seam+halfAfter))
    // Preserva respiro visível de LipSync antes da próxima cobertura sem encavalar overlays
    if(a<lastOverlayEnd+.75)a=round2(Math.max(a,Math.min(seam-.4,lastOverlayEnd+.75)))
    if(a>=seam-.25||b<=seam+.25||b-a<1.1)return false
    const track=preferredTracks.find(t=>canPlaceOn(t,a,b))
    if(!track)return false
    const n=(seed+left.cutIndex+right.cutIndex)%3
    // O coro tem lugar garantido; nas outras coberturas a IA pode escolher entre as faixas livres.
    const allowed=allowAudienceSinging&&track==='audience'?[track]:preferredTracks.filter(t=>canPlaceOn(t,a,b))
    const section=right.section||left.section
    if(track==='audience'){
      const trigger=right.seg?.trigger??left.seg?.trigger??'verse'
      const energy=right.seg?.energy??left.seg?.energy??'medium'
      const allowedFamilies=allowAudienceSinging?['audience_singing']:['human_micro_stories']
      let idea=pickVariedConcertIdeaForSegment({layer:'layerB_flow_broll',trigger,energy,seed:p.id+':bridge:'+left.cutIndex,usedIds:used,hasBand:config.withBand})
      if(!allowedFamilies.includes(idea.family)){
        const alternatives=LIVE_DIRECTOR_CREATIVE_REPERTOIRE.filter(v=>allowedFamilies.includes(v.family)&&!v.requiresBand&&!used.has(v.id))
        idea=alternatives.find(v=>v.triggers.includes(trigger))??alternatives[(seed+left.cutIndex)%Math.max(1,alternatives.length)]??idea
      }
      used.add(idea.id)
      add('audience',idea.titlePt,a,b,`${idea.directorCuePt} ${idea.cameraHintPt}. Actual audience from the reference, facing stage; ${audienceCue(allowAudienceSinging)}`,audienceCam,['audience','stage'],idea.motionHintPt,section,'',allowAudienceSinging,allowed,true)
      audiencePlaced++
    }else if(track==='band'&&musicians.length){
      const m=musicians[(seed+vocalBridgeCount+left.cutIndex)%musicians.length]
      add('band','Acompanhamento · '+m.name,a,b,`Cinematic instrument detail and face of ${m.name}, playing naturally in their marked position, excluding the lead singer from the frame`,closeCam(m.id)??camera(n).id,['band','stage'],'Short tracking move bridging the vocal transition',section,'',false,allowed,true)
    }else{
      addInsert('',a,b,camera(n).id,section,allowed,true)
    }
    lastOverlayEnd=b
    lastOverlayTrack=track
    return true
  }

  // Cobertura só onde a tomada do cantor ficaria longa demais (ou no coro da plateia); nas outras trocas as falas viram uma tomada só.
  const joined=new Set<number>()
  let takeStart=0
  // Na troca de cantor o corte seco já é natural: só pede cobertura quando faz tempo que o clipe não sai dos cantores.
  let runStart=0
  for(let i=0;i<baseMeta.length-1;i++){
    const left=baseMeta[i],right=baseMeta[i+1]
    if(left.vocal&&(i===0||!baseMeta[i-1].vocal))takeStart=runStart=left.start
    if(left.vocal&&right.vocal){
      const singing=config.audience&&crowdMaySing(i)
      if(left.voice!==right.voice){
        takeStart=right.start
        if(!singing&&right.end-runStart<=MAX_SINGER_TAKE)continue
      }else if(!singing&&right.end-takeStart<=MAX_SINGER_TAKE){joined.add(i);continue}
      takeStart=right.start
      const pool:SceneDraft['track'][]=[]
      if(config.audience)pool.push('audience')
      if(config.withBand&&musicians.length)pool.push('band')
      pool.push('broll')
      // Rotaciona de forma orgânica, sem repetir a mesma faixa seguida; o coro da plateia tem o lugar garantido no refrão
      let ordered:SceneDraft['track'][]
      if(singing){
        ordered=['audience',...pool.filter(t=>t!=='audience')]
      }else{
        const shift=vocalBridgeCount%pool.length
        ordered=[...pool.slice(shift),...pool.slice(0,shift)]
        if(ordered.length>1&&ordered[0]===lastOverlayTrack){
          ordered=[...ordered.slice(1),ordered[0]]
        }
      }
      if(placeBridge(left,right,ordered,singing)){takeStart=runStart=lastOverlayEnd;vocalBridgeCount++;if(singing&&lastOverlayTrack==='audience')sungChoruses.add(chorusOf[i])}
    }else if(config.audience&&!left.vocal&&!right.vocal&&i>0&&left.end-left.start>=3&&right.end-right.start>=3){
      // Em trechos instrumentais longos, insere reações silenciosas da plateia também sobre a troca de planos
      if(instrumentalBridgeCount%2===0){
        placeBridge(left,right,['audience'],false)
      }
      instrumentalBridgeCount++
    }
  }

  // Fallback para músicas muito curtas (1 único corte vocal sem emenda LipSync→LipSync): mantém reação da plateia na troca de saída do canto.
  if(config.audience&&audiencePlaced===0){
    const vocalIdx=baseMeta.findIndex((b,idx)=>b.vocal&&idx<baseMeta.length-1)
    if(vocalIdx>=0){
      placeBridge(baseMeta[vocalIdx],baseMeta[vocalIdx+1],['audience'],false)
    }else if(baseMeta.length>=2){
      placeBridge(baseMeta[0],baseMeta[1],['audience'],false)
    }
  }

  // Une as falas seguidas e tira o que ficaria atrás da cobertura: ninguém vê, e cada segundo de LipSync é pago.
  const gone=new Set<AutomaticScene>()
  for(let i=baseMeta.length-2;i>=0;i--){
    const a=baseScene[i],b=baseScene[i+1]
    if(!joined.has(i)||!a||!b)continue
    a.spec={...a.spec,end:b.spec.end,lyric:[a.spec.lyric,b.spec.lyric].filter(Boolean).join(' ')}
    gone.add(b)
  }
  const covers=result.filter(s=>s.spec.overlay).map(s=>s.spec)
  return result.filter(s=>!gone.has(s)).flatMap(s=>{
    if(s.spec.overlay)return [s]
    const span=visibleSpan(s.spec,covers)
    if(!span)return []
    const lyric=s.spec.lyric&&captionsInRange(cleanCaptions,span.start+.15,span.end-.15).map(c=>c.text).join(' ').trim()||s.spec.lyric
    return [composeScene({...s.spec,...span,lyric},config,layout)]
  })
}

const clampCoord=(v:number,min:number,max:number)=>Math.min(max,Math.max(min,v))
export function addDetailCameras(layout:StageLayout,audience:boolean){
  for(const e of layout.entities.filter(x=>x.kind==='musician'||x.kind==='singer'||x.kind==='prop'&&/microfone/i.test(x.name))){
    if(layout.cameras.length>=30)break
    const camName=stageDetailCameraName(e.name)
    if(layout.cameras.some(c=>c.name===camName))continue
    layout.cameras.push({id:randomUUID(),name:camName,position:{x:clampCoord(e.position.x+.7,-100,100),y:clampCoord(e.position.y-2.5,-100,100),z:1.55},target:{x:clampCoord(e.position.x,-100,100),y:clampCoord(e.position.y,-100,100),z:clampCoord(e.position.z+1.35,0,30)},fov:28,locked:false,photoRefId:null})
  }
  if(audience&&layout.cameras.length<32&&!layout.cameras.some(c=>c.name==='Plateia · contra-plano'))layout.cameras.push({id:randomUUID(),name:'Plateia · contra-plano',position:{x:0,y:-2,z:1.7},target:{x:0,y:-9,z:1.3},fov:48,locked:false,photoRefId:null})
}
