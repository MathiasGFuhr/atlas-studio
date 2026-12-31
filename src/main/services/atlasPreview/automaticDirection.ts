import { beatLightsPrompt,REALISM_PROMPT,brollMayShowPerformance } from '../../../shared/atlasPreview/sceneRealism'
import { isOpeningScene } from './previewOpening'
import { MAX_SCENE_OBJECTS,objectsInText,storyObjects } from '../../../shared/atlasPreview/storyObjects'
import { storyPlaces, type StoryPlace } from '../../../shared/atlasPreview/storyPlaces'
import { randomUUID } from 'node:crypto'
import { resolvePreviewVideoEngine, stageDetailCameraName, type PreviewAutomaticConfig, type PreviewCaption, type PreviewProject, type PreviewReferenceJob, type SceneDraft, type StageLayout } from '../../../shared/atlasPreview/contracts'
import { captionsInRange, filterHallucinatedPreviewCaptions, isCutActivelySung } from '../../../shared/atlasPreview/captions'
import { bandMovements, singerShots, type SingerShot } from '../../../shared/atlasPreview/shotGrammar'
import { detailCamera, SHOT_ANGLES, spreadAngles, type ShotAngle } from '../../../shared/atlasPreview/shotAngles'
import { visibleSpan } from '../../../shared/atlasPreview/timeline'
import { splitCutsByCrowd, voiceAt, voiceTakes, type PreviewVoice, type PreviewVoiceTake, type PreviewVoiceTurn } from '../../../shared/atlasPreview/voices'
import { hasBigStage,isFree,PRESENTATIONS,showCameras,tellsStory } from '../../../shared/atlasPreview/presentations'
import type { FlowMusicPlan } from '../../../shared/flowMusic'
import { LIVE_DIRECTOR_CREATIVE_REPERTOIRE,type LiveDirectorCreativeEnergy,pickVariedConcertIdeaForSegment } from '../../../shared/liveDirector/creativeRepertoire'
import { analyzeMusicalStructure } from '../neural/NeuralCinematographyPlanner'
import type { LiveDirectorArtistCast } from '../../../shared/liveDirector/contracts'

const setting=(c:PreviewAutomaticConfig)=>PRESENTATIONS[c.presentation].setting
/** A ideia aprovada pelo usuário manda no visual; campos vazios não entram no prompt. */
const line=(label:string,text:string|undefined)=>text?.trim()?` ${label}: ${text.trim().replace(/[.\s]+$/,'')}.`:''
/** Com lugares próprios, cada texto leva só o lugar dele: o resumo de todos misturaria um no outro. */
const placeLine=(place:StoryPlace)=>place.look?line(place.key==='stage'?'Set and scenery':'Place of this shot',`${place.name}. ${place.look}`):''
const conceptWorld=(c:PreviewAutomaticConfig,withSet=true,place?:StoryPlace)=>c.concept?` APPROVED CLIP IDEA, follow it faithfully:${isFree(c.presentation)?line('Video format',c.concept.format):''}${place?placeLine(place):withSet?line('Set and scenery',c.concept.scenery):''}${line('Lighting',c.concept.lighting)}${line('Color palette',c.concept.palette)}${line('Mood',c.concept.mood)}`:''
/** A prancha oficial define identidade e estilo do artista; o novo Look veste o figurino aprovado com acabamento de cinema. */
const newClothes='Do NOT copy the clothing worn in the attached official sheet: use it strictly as an immutable reference for face, hair, age, build, skin texture and distinctive marks (never mirror tattoos), while honoring the artist\'s authentic visual charisma and genre presence. Dress the performer exclusively in this clip\'s approved outfit with cinema wardrobe-department craftsmanship: tactile natural fabric grain, real garment weight, authentic drape and layering, subtle lived-in patina, characterful footwear and accessories, and relaxed confident artist stance — never stiff mannequin posture, cheap catalog clothing or flat plastic-looking solid color blocks.'
const MAX_CROWD_SINGING=3
/** Planos do palco de longe por música, e a distância mínima entre eles (s): poucos, para continuarem fortes. */
const MAX_STAGE_FAR=5
const STAGE_FAR_GAP=12
/** Tomada mais longa do cantor sem cobertura (s). Fica bem dentro da faixa recomendada do LTX-2.3 (6 a 18 s). */
export const MAX_SINGER_TAKE=12
const short = (s:string) => s.trim().slice(0,160).trimEnd() || 'Cena'
export function referencePlan(c:PreviewAutomaticConfig,l:StageLayout,main:LiveDirectorArtistCast|null,second:LiveDirectorArtistCast|null,identity:{main:string;second?:string;band?:string;stage?:string;microphone?:string}):PreviewReferenceJob[]{
  const jobs:PreviewReferenceJob[]=[],story=tellsStory(c.presentation),free=isFree(c.presentation),places=storyPlaces(c)
  const freeWorld=(place?:StoryPlace)=>`One original ${setting(c)}. Creative brief: ${c.brief||main?.musicalStyleNotes||'Choose cinematography worthy of the biggest screen, matching the artist profile.'}${conceptWorld(c,true,place)}`
  const world = free?freeWorld(places[0]):`One original ${setting(c)}.${story?' MAIN LOCATION: when the scenery lists several places, use only the first one here.':''} ${c.audience?'Audience facing the stage, physically beyond the front edge.':'Private performance with NO audience, no concert crowd.'} Creative brief: ${c.brief||main?.musicalStyleNotes||'Choose refined contemporary cinematography matching the artist profile.'}${conceptWorld(c)} Preserve the same world, time of day, set materials, lighting and outfit throughout.`
  // Look e BandSheet são fotos de estúdio neutro: nunca misturar cores de refletor ou arquitetura do palco na roupa.
  const lookContext = `Wardrobe reference for one original ${setting(c)}.${c.brief?.trim()?` Creative brief: ${c.brief.trim()}.`:main?.musicalStyleNotes?.trim()?` Artist style: ${main.musicalStyleNotes.trim()}.`:''}${c.concept?.mood?.trim()?line('Mood',c.concept.mood):''}`
  const add=(key:string,title:string,role:PreviewReferenceJob['role'],prompt:string,dependencies:string[]=[],sourceIds:string[]=[],cameraId?:string)=>jobs.push({key,title,role,prompt:(prompt.slice(0,7000)+(role==='stage'||role==='camera'?REALISM_PROMPT:'')).slice(0,8000),dependencies,sourceIds,cameraId,status:'waiting'})
  const singer=(key:string,cast:LiveDirectorArtistCast|null,source:string,name:string,wardrobe?:string)=>add(key,'Look · '+name,'singer',
    `Professional photorealistic CHARACTER SHEET for ${name}, using the attached official identity as immutable facial and body reference. ${cast?.immutableTraits??''} ${cast?.distinctiveMarks??''}. ${lookContext}${wardrobe?.trim()?line('Approved outfit for this performer, reproduce exactly',wardrobe):line('Wardrobe notes',cast?.wardrobeNotes)} ${newClothes} One clean organized reference board, neutral medium-grey studio background with soft natural studio light, identical person in every panel: full-body front, three-quarter, profile and rear; matched head close-ups front, three-quarter left and right, profile; large hero portrait and detail panels for garment tailoring, fabric texture, footwear, accessories and distinctive marks. Do not change age, anatomy, facial identity or clothing between angles. No extra performers.`,[],[source])
  const singers=l.entities.filter(e=>e.kind==='singer')
  singer('singer',main,identity.main,singers[0].name,c.concept?.wardrobeSinger)
  if(second&&identity.second){singer('singer2',second,identity.second,singers[1].name,c.concept?.wardrobeSecond);add('duo','Dupla · looks reunidos','singer','Clean single full-body reference photo of BOTH exact performers from the two approved-source look sheets, standing side by side with their own distinct faces, outfits and proportions. Neutral background, no extra people, no swapping faces or garments.',['singer','singer2'])}
  if(c.withBand)add('band','BandSheet · figurino e instrumentos','band',
    `Photorealistic BAND SHEET on clean neutral light grey studio background: a single full-length lineup of the exact musicians from the official attached sheet, excluding the lead singer(s). Musicians' immutable identities, hair, tattoos and official instruments (ignore any old clothing mentioned in member notes; dress every musician strictly in the approved band outfits below): ${main?.bandMembers.map(m=>m.name+' — '+m.instrument+' '+(m.appearanceNotes??'')).join('; ')}. ${lookContext}${line('Approved band outfits, reproduce exactly',c.concept?.wardrobeBand)} ${newClothes} Give them bold, cohesive, individually distinctive stage-worthy looks tailored to their musical genre. Include individual aligned facial portraits below the full-body lineup, with each musician's exact instrument, finish, clothing, hair, accessories. Every panel preserves each individual's identity and guitar/bass/drum equipment. No extra musicians. BACKGROUND: plain seamless light grey studio backdrop in every panel, including the portraits. Remove any place shown in the attached sheet: no landscape, sky, building, stage, vehicle or crowd.`,[],identity.band?[identity.band]:[])
  if(!story)add('microphone','Microfone e pedestal','object',`Clean photorealistic equipment reference sheet for the ${c.formation==='duo'?'two distinct assigned vocal microphones and their stands':'lead vocalist microphone and its stand'}. ${main?.officialEquipmentNotes??''} ${world}${line('Approved objects and props',c.concept?.props)} Front and side product views, tight grille/handle detail, show full stand and mount. No people, no decorative text. Consistent design and exact number of microphones.`,[],identity.microphone?[identity.microphone]:[])
  // Cada objeto que volta no clipe tem a própria imagem: descrito só em texto, saía um diferente em cada cena.
  const objects=storyObjects(c)
  for(const o of objects)add(o.key,o.name,'object',`Photorealistic OBJECT REFERENCE SHEET ${o.board?'with every one of these real objects, each shown separately and large':'of ONE single real object'}: ${o.name}${o.english?` (${o.english})`:''}.${line('Exact description',o.look)} Clean organized board on a plain light grey background with neutral daylight: front three-quarter, side, rear and detail views${o.board?' of each object':' of the exact same object'}, with identical model, proportions, color, materials, wear and marks in every panel. If it is a vehicle, also show its interior: dashboard, steering wheel and seats. A real used object that exists today, at true scale. No people, no hands, no scenery, no text, no logos, no readable plates.`)
  const stageBackWall = c.audience
    ? ' SINGLE-FRONT STAGE ORIENTATION (MANDATORY): camera is in front of the stage looking toward the rear of the stage. Behind the stage backline there is ONLY a solid opaque rear stage backdrop, wall, dark curtains, lighting truss or stage architecture — STRICTLY ZERO audience, crowd, spectators, seating tiers, bleachers or stadium stands behind the stage (never a 360-degree or in-the-round stage).'
    : ''
  const performerOrientation = c.audience
    ? ' PERFORMER ORIENTATION LOCK (MANDATORY): the singer and EVERY band member ALWAYS stand facing FORWARD toward the front of the stage and toward the audience (which is in front of the stage, behind/around the camera) — NEVER place the singer or any band member with their backs turned to the audience. Behind the singer and behind every band member show ONLY the solid rear stage backdrop, backline equipment and concert lights — STRICTLY ZERO audience, crowd, spectators, seats, balconies, bleachers or stadium stands behind their backs.'
    : ''
  // Formato livre: uma foto por lugar, para cada um sair igual em todas as cenas dele.
  const placePhoto=(place?:StoryPlace)=>`Wide establishing photograph of one real place of this video, with nobody in it. ${freeWorld(place)}${objects.length?line('Leave these story objects out of this photo, they have their own reference',objects.map(o=>o.board?o.look:o.name).join(', ')):''} It is a real place at true scale, photographed at its most impressive, with depth and weather. If the performance happens here, whatever was built for it stands ready and empty. This photo establishes the look of this place in every scene set there. No sheet, no collage.`
  if(free){
    add('stage',places[0]?'Lugar · '+places[0].name:'Cenário principal','stage',placePhoto(places[0])+(identity.stage?' If a specific existing set reference is attached, preserve its design and geometry.':''),[],identity.stage?[identity.stage]:[])
    for(const place of places.slice(1))add(place.key,'Lugar · '+place.name,'stage',placePhoto(place))
  }else if(story)add('stage','Cenário principal da história','stage',`Wide establishing photograph of the main real location of this story, with nobody in it. ${world}${objects.length?line('Leave these story objects out of this photo, they have their own reference',objects.map(o=>o.board?o.look:o.name).join(', ')):''} It is a lived-in real place, not a performance space: no stage, no concert lighting, no microphone, no monitors. The resulting photo establishes the master look. No sheet, no collage. If a specific existing set reference is attached, preserve its design and geometry.`,[],identity.stage?[identity.stage]:[])
  else add('stage','Palco / cenário vazio','stage',`Wide frontal establishing photograph of the EMPTY physical stage/set. ${world}${stageBackWall}${line('Approved objects and props',c.concept?.props)} No performers, no crowd on or behind the stage. Design the set, architecture, solid rear backdrop, floor, instruments and monitors according to the registered stage positions; place the exact microphone(s) and stands at their assigned locations. The resulting photo establishes the master look. No sheet, no collage. If a specific existing set reference is attached, preserve its design and geometry.${objects.length?' Attached object sheets show story objects: include one only if the scenery places it on this set, exactly as shown.':''}`,['microphone',...objects.map(o=>o.key)],identity.stage?[identity.stage]:[])
  if(c.audience)add('audience','Plateia · vista do palco','stage',`Reverse wide photograph from the stage front looking OUT into the audience of the exact location in the stage reference. ${world}${line('Approved audience direction',c.concept?.audience)} Preserve venue geometry, barrier/aisles, light and surrounding landscape or architecture; audience faces and bodies oriented toward stage and camera, no musicians in view, no backs to the stage. One realistic photographic shot.`,['stage'])
  // A história não usa as vistas do elenco em cima do palco.
  if(story)return jobs
  const group=c.formation==='duo'?'duo':'singer'
  add('front','Palco completo · frontal','camera',`Master wide frontal photograph with entire exact cast and equipment in the same physical set. ${world}${performerOrientation} Use the attached look and stage reference(s); keep every person and their instrument at the assigned spatial guide coordinate. If the set has a stage, everyone stands on the stage floor, well inside its edges, never on the ground or among the audience. Show full bodies, actual stage footprint and clear relative positions. The only changes from the empty set are insertion of the exact performers. Natural lighting and anatomy. No text or board.`,[group,...(c.withBand?['band']:[]),'stage'],[],l.cameras[0].id)
  add('rear','Palco completo · reversa','camera',`Reverse photograph from behind the same performers, looking toward the front of the same set. ${world} Rotate camera, never rotate or rearrange the band: left/right naturally reverse with viewpoint. Every performer faces AWAY from this camera toward the front of the stage and audience — NEVER turn the singer or any band member to face the camera with their backs to the audience. Same garments, instruments, stands and spacing. Show the performers' backs naturally. No extra performers.`,['front','stage',...(c.audience?['audience']:[])],[],l.cameras[Math.min(3,l.cameras.length-1)].id)
  for(const [key,title,index] of [['left','Palco completo · lateral esquerda',1],['right','Palco completo · lateral direita',2]] as const)add(key,title,'camera',`Oblique wide photograph from the ${key} side of the exact same performance. ${world}${performerOrientation} Keep every singer, musician, microphone, prop and instrument at their assigned coordinate. Perspective and occlusion change naturally, not their placements. Use frontal master and stage reference. One still frame, no collage.`,['front','stage'],[],l.cameras[Math.min(index,l.cameras.length-1)].id)
  return jobs
}

/** O que o Atlas decide de cada cena (tempo, canto, referências, câmera do mapa); o plano vem da IA. */
export interface AutomaticSceneSpec {
  track:SceneDraft['track'];title:string;start:number;end:number;shot:string;cameraId:string;keys:string[];motion:string;section:string;lyric:string;singing:boolean
  /** Faixas que a IA pode escolher aqui sem quebrar a montagem. */
  choices:SceneDraft['track'][]
  /** Cobre a troca entre dois cortes. */
  overlay:boolean
  /** Função da cena na montagem, ligada à parte da música. */
  role?:string
  /** Quem canta, quando a dupla tem a lista confirmada. */
  voice?:PreviewVoice
  written?:boolean
  /** O cantor está calado: quem canta é o público. */
  crowdOnly?:boolean
  /** Clipe com história: o cantor aparece vivendo a cena, sem cantar. */
  living?:boolean
  /** Palco inteiro de longe, com as luzes na batida. */
  stageLights?:boolean
  bpm?:number|null
  /** De onde a câmera filma, se a cena ficar com o cantor ou a banda. */
  angle?:ShotAngle
  /** Parte da música, que decide o ângulo do cantor. */
  trigger?:string|null
  /** Chaves dos objetos com imagem própria que aparecem na cena. */
  objects?:string[]
  /** Formato livre: chave do lugar em que a cena acontece. */
  place?:string
}
export interface AutomaticScene {draft:SceneDraft;keys:string[];spec:AutomaticSceneSpec}
export interface WrittenScene {track:SceneDraft['track'];title:string;shot:string;motion:string;musician:string;objects?:string[];place?:string}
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
const soloCue=(solo:{name:string;other:string},angle?:ShotAngle)=>`Only ${solo.name} sings, ${atMicrophone(angle,'at their own assigned microphone')}; ${solo.other} is out of frame or softly out of focus with mouth closed`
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
const audienceCue=(singing:boolean,crowdOnly=false)=>crowdOnly
  ? 'the audience alone is singing the words here while the singer stays silent: medium-close framing from inside the crowd, three to six people whose faces and mouths are large, unobstructed and clearly readable, all singing out loud together with open mouths'
  : singing
  ? 'open mouths naturally singing along with the chorus'
  : 'listening intently, applauding, raising hands or smiling emotionally to the music, closed mouths and NO singing'

/** As regras fixas entram por cima de qualquer texto, da IA ou do Atlas. */
function composeScene(spec:AutomaticSceneSpec,config:PreviewAutomaticConfig,layout:StageLayout):AutomaticScene{
    const {track,title,start,end,shot,motion,section,lyric,singing}=spec
    const story=tellsStory(config.presentation),living=!!spec.living,far=!!spec.stageLights,free=isFree(config.presentation)
    // A foto do público mostra o lugar principal: a plateia fica sempre nele.
    const places=storyPlaces(config),place=(track==='audience'?undefined:places.find(p=>p.key===spec.place))??places[0]
    const vocalRule=far
      ? 'STRICT NON-VOCAL SHOT: no readable singing lips. STAGE FROM AFAR: extreme wide view of the whole lit stage, small in the distance; performers are tiny figures without readable faces, no close or medium framing.'
      : living&&free
      ? `ACTING SHOT: ${singerNames(layout).join(' and ')}, the exact person from the attached look reference with the same face and outfit, living this moment, absorbed in the action and not looking at the camera. Mouth closed or relaxed: NOT singing, NOT speaking. Anyone else is an anonymous extra, distant, seen from behind or out of focus, except musicians from an attached band sheet.`
      : living
      ? `ACTING SHOT: ${singerNames(layout).join(' and ')}, the exact person from the attached look reference with the same face and outfit, living this moment of the story as its main character, absorbed in the action and not looking at the camera. Mouth closed or relaxed: NOT singing, NOT speaking, no microphone, no instrument, no stage, no crowd. Anyone else is anonymous, distant, seen from behind or out of focus.`
      : track==='singer'&&free
      ? 'LipSync framing (waist-up or closer, the singing mouth sharp, unobstructed and clearly readable; never a distant wide shot), singing with real emotion in the place and staging this shot describes.'
      : track==='singer'&&story
      ? 'LipSync framing (waist-up or closer, the singing mouth sharp, unobstructed and clearly readable; never a distant wide shot), singing with real emotion inside the story, with NO microphone, no stage and no concert lighting.'
      : track==='singer'
      ? 'LipSync framing (waist-up or closer, the singing mouth sharp, unobstructed and clearly readable at the microphone; never a distant wide shot).'
      : singing
      ? 'AUDIENCE SINGING SHOT: the crowd sings along with open mouths; DO NOT depict the lead singer at a vocal microphone and no oversized floating props.'
      : track==='broll'&&free
      ? 'STRICT NON-VOCAL SHOT: the lead singer and the band are NOT in this frame and nobody sings. Any person is an anonymous extra, distant, seen from behind or out of focus, never the subject.'
      : track==='broll'
      ? 'STRICT NON-VOCAL SHOT: DO NOT depict the lead singer singing or speaking at a vocal microphone in this frame; no singing lips and no oversized floating props. EMPTY FRAME: absolutely no people, no musicians, no hands, no silhouettes, no figures seen from behind.'+(brollMayShowPerformance(config.presentation)?'':' No musical instruments, no microphones, no stage equipment.')
      : 'STRICT NON-VOCAL SHOT: DO NOT depict the lead singer singing or speaking at a vocal microphone in this frame; no singing lips and no oversized floating props.'
    const solo=track==='singer'?soloVoice(spec.voice,layout):null
    const mid=(start+end)/2
    const moment=config.concept?.moments.find(m=>mid>=m.start&&mid<m.end)
    // O cenário descrito é o do palco: no B-roll ele trazia o palco de volta.
    const direction=config.concept?`${conceptWorld(config,track!=='broll'||far||brollMayShowPerformance(config.presentation),place)}${spec.written?'':line('Camera language',config.concept.camera)}${line('Direction for this moment, only where compatible with the framing rule above',moment&&!spec.written?[moment.title,moment.idea].filter(Boolean).join(' - '):'')}`:''
    const opening=isOpeningScene(spec)
    const openingLook=opening?' OPENING FRAME OF THE VIDEO: one bold, instantly readable subject with the action already happening, strong contrast and depth; never an empty stage, an empty set or a general view of the place.':''
    const audienceLine=free&&track!=='audience'
      ?config.audience?'People watching the performance appear only when this shot names them: performers face them, and nobody watches from behind the performers.':'No concert audience.'
      :!config.audience
      ?'No audience anywhere.'
      :track==='broll'&&!far
        ?'No audience in frame.'
        :(track==='singer'||track==='band')&&!['crowd','edge','turned'].includes(spec.angle??'')
          ?'Performers face forward toward the audience (behind the camera, out of frame). Behind the singer and band show ONLY the solid rear stage backdrop, backline equipment and stage lights — ZERO audience, crowd, seats, bleachers or stadium stands behind their backs; NEVER depict the singer or any band member with their back turned to the audience.'
          :(track==='singer'||track==='band')&&spec.angle!=='turned'
            ?'Performers face forward toward the audience in front of the stage; the crowd appears ONLY in the lower foreground in front of the stage, NEVER behind the singer or band; behind their backs show ONLY the solid rear stage backdrop and concert lights.'
            :'Audience only where the camera can physically see it; all audience faces orient toward the stage, and performers face toward the audience (never with their backs to the crowd).'
    const imagePrompt=`Real photographic frame from a filmed music video, ${track==='broll'&&!far&&!brollMayShowPerformance(config.presentation)?'cutaway of the real world around the song, not the performance':setting(config)}. ${shot}. ${vocalRule}${openingLook} Musical section: ${section}. ${lyric&&track==='singer'?'Emotional context of the exact sung lyric: '+lyric.slice(0,260)+'. ':''} ${config.brief}.${direction} ${free&&track!=='audience'?`${track==='broll'&&!living?'':'Match the exact identity, outfit and instruments of the attached look references. '}The attached place photo is exactly where this shot happens: same architecture, landscape, hour and light, from this shot\'s own camera position.`:story&&(track==='singer'||living)?'Match the exact identity and outfit of the attached look reference. The attached set photo is the main location of the story: match it when the shot happens there; otherwise keep the same region and color treatment.':track==='broll'&&!far?'Match the time of day, light, colors and materials of the attached set photo; it is a style reference only: do not repeat its framing, its stage or its equipment.':'Match the attached generated project-specific visual references exactly: identities, wardrobe, equipment, light, set geometry, fixed world positions.'} ${audienceLine} Do not include captions, sheet panels, logos, diagrams or invented musicians.`.slice(0,8000)
    const draft:SceneDraft={track,title:short(title),start,end,imagePrompt,videoPrompt:`${motion}.${opening?' The action is already under way in the very first frame: no fade-in and no slow start.':''}${track==='singer'||spec.written?'':line('Camera language',config.concept?.camera)} ${living?'The singer keeps the same face and outfit and acts naturally, without singing or speaking.':far?'The camera stays far from the stage.':track==='broll'?'Nobody enters the frame at any moment. Keep the composition of the frame.':'Preserve the exact position, identity and appearance in the frame.'} ${track==='singer'?'Sing or speak precisely in sync with the original audio; keep mouth clearly visible.'+(solo?` Only ${solo.name} sings; anyone else in the frame keeps the mouth closed.`:''):far?beatLightsPrompt(spec.bpm)+'.':singing?'The crowd sings along naturally with the vocals.':'Pure non-vocal instrumental or reaction cutaway; no singing, no vocal lip movement.'}`,engine:resolvePreviewVideoEngine({track,singing,stageLights:far}),...(far?{stageLights:true}:{}),...(track==='audience'?{singing}:{}),...(track==='singer'&&spec.voice?{voice:spec.voice}:{}),...((track==='singer'||track==='band')&&spec.angle?{angle:spec.angle}:{}),layoutId:layout.id,cameraId:spec.cameraId,referenceIds:[],motion:[{start:0,end:end-start,camera:motion.slice(0,200),action:shot.slice(0,1000)}],locked:false}
    const objects=track==='audience'||far?[]:spec.objects??objectsInText([shot,moment?.title,moment?.idea].join(' '),storyObjects(config))
    const keys=spec.keys.map(k=>k==='stage'&&place&&track!=='audience'?place.key:k)
    return {draft,keys:[...new Set(keys)].slice(0,3).concat(objects.slice(0,MAX_SCENE_OBJECTS)),spec}
}

const BAND_IN_SHOT=/\b(the band|bandmates?|musicians?|guitarists?|bassists?|drummers?|violinists?|fiddlers?|keyboardists?|pianists?|accordionists?|percussionists?|cellists?)\b/i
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
  if(track!=='broll')next.living=next.stageLights=undefined
  const objects=storyObjects(config)
  next.objects=[...new Set([...(written.objects??[]).filter(k=>objects.some(o=>o.key===k)),...objectsInText(`${written.shot} ${written.motion}`,objects)])]
  if(storyPlaces(config).some(p=>p.key===written.place))next.place=written.place
  // No formato livre a banda pode aparecer junto do cantor: sem a prancha, o gerador inventaria outros músicos.
  if(isFree(config.presentation)&&config.withBand&&(track==='singer'||next.living)&&BAND_IN_SHOT.test(written.shot))next.keys=[...base.keys,'band']
  if(track==='singer'&&tellsStory(config.presentation))next.shot+=`. ${solo?.name??singers.join(' and ')} singing, ${solo||singers.length===1?'mouth':'both mouths'} sharp and clearly readable`+(solo?`. Only ${solo.name} sings; ${solo.other} is out of frame or softly out of focus with mouth closed`:'')
  else if(track==='singer'&&solo)next.shot+=`. ${solo.name}, mouth sharp and clearly readable. ${soloCue(solo,base.angle)}`
  else if(track==='singer')next.shot+=`. ${singers.join(' and ')}, ${singers.length>1?'both at their assigned microphones, both mouths':'mouth'} sharp and clearly readable ${atMicrophone(base.angle,'at the exact microphone')}`
  if(track==='band'){
    const name=findMusician(musicians.map(e=>e.name),written.musician)
    const m=musicians.find(e=>e.name===name)
    if(!m)throw new Error('Músico fora do mapa.')
    next.shot+=`. Focused strictly on ${m.name} playing their exact instrument at the assigned position, excluding the lead singer from the frame`
    next.cameraId=closeCamera(layout,m.name)??base.cameraId;next.keys=['band','stage']
  }
  if(track==='audience'){next.shot+=`. Actual audience from the reference, facing stage; ${audienceCue(base.singing,base.crowdOnly)}`;next.cameraId=audienceCamera(layout);next.keys=['audience','stage']}
  if(track==='broll'&&!next.living&&!next.stageLights)next.keys=['stage']
  return composeScene(next,config,layout)
}

/** Longe da marca ou virado para trás, o cantor leva o microfone na mão. */
const atMicrophone=(angle:ShotAngle|undefined,fixed:string)=>angle==='edge'||angle==='turned'?'with the microphone held in one hand just below the chin':fixed

/** Texto fixo do cantor: o plano da parte da música, com quem canta. */
function sungShot(spec:AutomaticSceneSpec,look:SingerShot,config:PreviewAutomaticConfig,layout:StageLayout):string{
  const names=singerNames(layout),solo=soloVoice(spec.voice,layout),duo=names.length>1&&!solo,who=solo?.name??names[0]
  if(tellsStory(config.presentation))return `${look.framing} of ${duo?names.join(' and '):who} singing inside the story, in the place where it happens, mouth sharp and clearly readable`
  const shot=duo
    ? `${look.framing}, two-shot of ${names.join(' and ')}, both remaining at their assigned microphones; show both faces and mouths clearly readable, no invented attribution of which voice sings`
    : `${look.framing} of ${who}, mouth sharp and clearly readable ${atMicrophone(look.angle,'at their exact microphone')}${solo?'. '+soloCue(solo,look.angle):''}`
  return shot+(look.light?`. Light accent consistent with the set: ${look.light}`:'')
}

/** Esqueleto da montagem: tempo, faixa, canto e referências. O texto fixo serve só de proteção se a IA não entregar uma cena. */
export function automaticScenes(p:PreviewProject,plan:FlowMusicPlan,config:PreviewAutomaticConfig,layout:StageLayout,captionsInput?:PreviewCaption[],turns?:PreviewVoiceTurn[]):AutomaticScene[]{
  const singers=layout.entities.filter(e=>e.kind==='singer')
  const musicians=layout.entities.filter(e=>e.kind==='musician')
  if(!plan.cuts.length||Math.abs(plan.durationSec-p.duration)>.3)throw new Error('A análise musical não corresponde ao áudio do Preview.')
  const cleanCaptions=filterHallucinatedPreviewCaptions(captionsInput??plan.captions??p.captions??[],p.duration)
  const allTakes=turns?.length?voiceTakes(turns):[]
  const takes=config.formation==='duo'&&singers.length>1?allTakes.filter(t=>t.voice!=='crowd'):[]
  // Sem plateia no clipe não há quem mostrar cantando: o trecho segue como antes.
  const crowdTakes=config.audience?allTakes.filter(t=>t.voice==='crowd'):[]
  const crowdJoins=config.audience?(turns??[]).filter(t=>t.withCrowd):[]
  // O canto é decidido no corte inteiro: o pedaço da resposta do outro cantor pode não ter legenda.
  const whole=plan.cuts.map((c,i)=>({...c,sung:isCutActivelySung(c,plan.cuts,i,cleanCaptions)}))
  // O trecho só da plateia sai do cantor, mesmo que a legenda tenha a letra; o resto do corte dividido precisa ter letra para seguir cantado.
  const pieces=splitCutsByCrowd(whole,crowdTakes)
  const divided=pieces.length>whole.length
  const heard=pieces.map((c,i)=>({...c,...(divided?{sceneNumber:i+1}:{}),sung:!c.crowd&&c.sung&&(!divided||whole.some(w=>w.editStartSec===c.editStartSec&&w.editEndSec===c.editEndSec)||!cleanCaptions.length||captionsInRange(cleanCaptions,c.editStartSec,c.editEndSec,.35).length>0)}))
  const cuts=takes.length?splitCutsByVoice(heard,takes,c=>c.sung).map((c,i)=>({...c,sceneNumber:i+1})):heard
  const segments=analyzeMusicalStructure({cuts:cuts.map(c=>{const sung=c.sung||c.crowd;return{sceneNumber:c.sceneNumber,startSec:c.editStartSec,endSec:c.editEndSec,requiresLipSync:sung,intervalClass:sung?c.intervalClass:'instrumental',lyricText:sung?(c.editorialLyricExcerpt??''):'',sectionLabel:c.section??c.label}}),durationSec:p.duration,bpm:plan.bpm,bandInstruments:musicians.map(m=>m.name)})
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
  const floor:Insert={title:'Luz rasante no piso',shot:'Extreme low-angle macro along the floor of this set, warm light raking across the surface texture, background dissolved into soft bokeh',motion:'Slow lateral slider move at floor height with a gentle light change'}
  const material:Insert={title:'Textura do cenário',shot:'Tight 85mm detail of the scenery material of this set, light grazing its surface and slowly revealing relief and color',motion:'Light slides slowly across the material, camera drifting sideways'}
  const surroundings:Insert={title:'Entorno do cenário',shot:'Quiet detail of the surroundings of this set: architecture, window, foliage or sky, whichever truly belongs to the location in the set photo, in the same light',motion:'Gentle drift with natural movement of air and light'}
  const sky:Insert={title:'Céu do lugar',shot:'Real sky above this place at the same time of day as the set photo, with rooftops, treetops or hills of the region along the lower edge',motion:'Slow crane rise while clouds and leaves move at natural speed'}
  const inserts:Insert[]={show:[place,surroundings,sky],dvd:[place,surroundings,sky],studio:[surroundings,material,sky],acoustic:[surroundings,material,floor,sky],solo:[surroundings,material,sky],clip:[surroundings,material,sky],free:[surroundings,material,sky]}[config.presentation]
  // Clipe com história: em duas de cada três coberturas o cantor aparece vivendo a letra, sem cantar.
  const story=tellsStory(config.presentation)
  const living:Insert[]=[
    {title:'Caminhando na história',shot:'Medium-wide 35mm shot of the singer walking through this place in the natural light of the hour, lost in thought',motion:'Steady tracking move beside the walk'},
    {title:'Um momento sozinho',shot:'Medium 50mm shot of the singer sitting quietly in this place, looking away from the camera as a memory comes back',motion:'Slow push-in at natural speed'},
    {title:'Um gesto da história',shot:'Three-quarter 65mm shot of the singer pausing at a doorway or window of this place, one hand resting on the frame, looking outside',motion:'Gentle lateral drift with natural light on the face'},
  ]
  let storyCount=0
  const stageFar:Insert[]=[
    {title:'Palco de longe',shot:config.audience?'Extreme wide 24mm shot from the very back of the audience, above a dark sea of heads, the whole lit stage small in the distance with light beams reaching over the crowd':'Extreme wide 24mm shot from far in front of the stage, the whole lit stage small in the surrounding darkness with light beams reaching out',motion:'Very slow lateral crane drift'},
    {title:'O palco inteiro aceso',shot:'Distant wide shot from a high side position far from the stage, the complete stage and lighting rig glowing against the dark surroundings, beams crossing in light haze',motion:'Very slow high lateral drift'},
    {title:'Luzes do palco ao longe',shot:'Extreme wide symmetrical view from far away at eye level, the bright stage centered and small, light spilling over everything in front of it',motion:'Barely perceptible slow rise'},
  ]
  const farAt:{start:number;end:number}[]=[]
  const canStageFar=(start:number,end:number)=>hasBigStage(config.presentation)&&start>.05&&end-start>=1.1&&farAt.length<MAX_STAGE_FAR&&farAt.every(f=>start-f.end>=STAGE_FAR_GAP||f.start-end>=STAGE_FAR_GAP)
  const addStageFar=(prefix:string,start:number,end:number,section:string,overlay:boolean)=>{
    const v=stageFar[(seed+farAt.length)%stageFar.length]
    farAt.push({start,end})
    add('broll',prefix+v.title,start,end,v.shot,camera(0).id,['front','stage'],v.motion,section,'',false,['broll'],overlay,undefined,false,false,true)
  }
  let insertCount=seed
  const addInsert=(prefix:string,start:number,end:number,camId:string,section:string,choices:SceneDraft['track'][]=['broll'],overlay=false,far=false)=>{
    if(far&&canStageFar(start,end)){addStageFar(prefix,start,end,section,overlay);return}
    if(story&&storyCount++%3!==2){
      const v=living[(seed+storyCount)%living.length]
      add('broll',prefix+v.title,start,end,v.shot,camId,[group,'stage'],v.motion,section,'',false,choices,overlay,undefined,false,true)
      return
    }
    const v=inserts[insertCount++%inserts.length]
    add('broll',prefix+v.title,start,end,v.shot,camId,['stage'],v.motion,section,'',false,choices,overlay)
  }
  let cursor=0
  const add=(track:SceneDraft['track'],title:string,start:number,end:number,shot:string,cameraId:string,keys:string[],motion:string,section:string,lyric:string,singing=false,choices:SceneDraft['track'][]=[track],overlay=false,voice?:PreviewVoice,crowdOnly=false,living=false,stageLights=false,role?:string)=>{
    if(end-start<.05)return
    result.push(composeScene({track,title,start,end,shot,cameraId,keys,motion,section,lyric,singing,choices,overlay,...(voice?{voice}:{}),...(crowdOnly?{crowdOnly}:{}),...(living?{living}:{}),...(stageLights?{stageLights,bpm:plan.bpm}:{}),...(role?{role}:{})},config,layout))
  }
  let audiencePlaced=0
  const crowdIdea=(families:string[],trigger:string,energy:LiveDirectorCreativeEnergy,key:string,at:number)=>{
    let idea=pickVariedConcertIdeaForSegment({layer:'layerB_flow_broll',trigger,energy,seed:p.id+key,usedIds:used,hasBand:config.withBand})
    if(!families.includes(idea.family)){
      const alternatives=LIVE_DIRECTOR_CREATIVE_REPERTOIRE.filter(v=>families.includes(v.family)&&!v.requiresBand&&!used.has(v.id))
      const pool=alternatives.length?alternatives:LIVE_DIRECTOR_CREATIVE_REPERTOIRE.filter(v=>families.includes(v.family)&&!v.requiresBand)
      idea=pool.find(v=>v.triggers.includes(trigger))??pool[(seed+at)%Math.max(1,pool.length)]??idea
    }
    used.add(idea.id)
    return idea
  }
  const baseScene:(AutomaticScene|undefined)[]=[]
  const baseMeta:{track:SceneDraft['track'];start:number;end:number;vocal:boolean;crowd:boolean;section:string;lyric:string;seg:typeof segments[number];cutIndex:number;voice?:PreviewVoice;choice?:string}[]=[]
  for(let i=0;i<cuts.length;i++){
    const cut=cuts[i],seg=segments[i]
    // Keep exact cut boundaries except harmless duration/rounding discrepancies.
    if(Math.abs(cut.editStartSec-cursor)>.3)throw new Error('Os cortes não cobrem a música continuamente.')
    const start=cursor,end=i===cuts.length-1?p.duration:Math.min(p.duration,cut.editEndSec)
    if(end-start<.05)throw new Error('Corte musical inválido.')
    cursor=end
    const n=(seed+i)%3
    const vocal=cut.sung
    // Fora do canto, a escolha do editor decide: banda mostra músico, instrumental mostra o lugar, plateia mostra o público.
    // O pedaço sem canto de um corte marcado como canto (dividido pela escuta) não tem escolha própria.
    const choice=vocal||cut.editorChoice==='canto'?undefined:cut.editorChoice
    // A escuta diz que só o público canta; quem marcou banda ou instrumental no editor continua mandando.
    const crowd=!!cut.crowd&&(!choice||choice==='plateia')
    const section=vocal||crowd?(seg?.labelPt??cut.section??cut.label):(i===0?'Abertura instrumental':seg?.labelPt??'Trecho instrumental')
    const matchedLyrics=captionsInRange(cleanCaptions,start,end).map(c=>c.text).join(' ').trim()
    const lyric=vocal||crowd?(matchedLyrics||cut.editorialLyricExcerpt||''):''
    const voice=vocal&&takes.length?voiceAt(takes,start,end):undefined
    let baseTrack:SceneDraft['track']
    const hasBand=config.withBand&&musicians.length>0
    const inserted=i===0?'Abertura · ':section+' · '
    if(vocal){
      baseTrack='singer'
      const solo=soloVoice(voice,layout),duo=singers.length>1&&!solo,who=solo?.name??singers[0].name
      // O plano nasce no fim, quando já se sabe quais falas viraram uma tomada só: antes disso, vizinhas podiam repetir o ângulo.
      add('singer',section+' · '+(duo?'Dupla':solo?solo.name:'Voz'),start,end,'Chest-up close-up',duo?camera(n).id:closeCamera(layout,who)??camera(n).id,[solo?voice==='secondary'?'singer2':'singer':group,...(story?['stage']:['front','microphone'])],['Slow controlled dolly-in gliding forward a few centimeters during the phrase','Gentle handheld camera breathing organically with the slow vocal phrase','Smooth vertical crane rise lifting from chest height to eye level'][n],section,lyric,false,undefined,false,voice)
      result.at(-1)!.spec.trigger=seg?.trigger??null
    }else if(crowd){
      baseTrack='audience'
      const idea=crowdIdea(['audience_singing'],seg?.trigger??'chorus',seg?.energy??'high',':crowd:'+i,i)
      add('audience','Plateia canta · '+section,start,end,`${idea.directorCuePt} ${idea.cameraHintPt}. Actual audience from the reference, facing stage; ${audienceCue(true,true)}`,audienceCam,['audience','stage'],idea.motionHintPt,section,lyric,true,['audience'],false,undefined,true)
      audiencePlaced++
    }else if(choice==='plateia'&&config.audience){
      baseTrack='audience'
      const sung=captionsInRange(cleanCaptions,start,end,.35).length>0
      add('audience',section+' · Plateia',start,end,`Intimate documentary view from inside the crowd, a small concrete human moment among the fans. Actual audience from the reference, facing stage; ${audienceCue(sung)}`,audienceCam,['audience','stage'],'Gentle handheld drift through the crowd',section,'',sung)
    }else if(!choice&&i>0&&!baseMeta[i-1].vocal&&!baseMeta[i-1].crowd&&canStageFar(start,end)){
      // O primeiro corte instrumental é do músico; o seguinte abre para o palco inteiro.
      baseTrack='broll'
      addStageFar(section+' · ',start,end,section,false)
    }else if(choice!=='banda_instrumental'&&(choice||i===0||!hasBand)||!hasBand){
      baseTrack='broll'
      // Nunca anexar photo(n) (com cantor no microfone) nem prancha solta de microfone em B-roll instrumental.
      addInsert(inserted,start,end,camera(n).id,section)
    }else{
      baseTrack='band'
      // Select only registered performers, with section-specific prioritization.
      const match=soloPlayer(musicians,cut.editorSubtype)??(seg?.trigger==='drum_fill'?musicians.find(m=>/bater|drum/i.test(m.name)):['solo','riff'].includes(seg?.trigger??'')?musicians.find(m=>/guit|viol|guitar/i.test(m.name)):undefined)
      const m=match??musicians[(seed+i)%musicians.length]
      // Usa apenas BandSheet + cenário vazio para focar no músico/instrumento sem puxar o cantor cantando.
      add('band',section+' · '+m.name,start,end,`Cinematic ${['low-angle 50mm','three-quarter front 65mm','tight 85mm instrument-and-face'][n]} performance shot focused strictly on ${m.name} playing their exact instrument at the assigned position, excluding the lead singer from the frame`,closeCam(m.id)??camera(n).id,['band','stage'],['Slow push-in toward the working hands and instrument','Smooth vertical crane rise from the instrument up to the musician face','Organic handheld sway breathing closely with the rhythm'][n],section,'',false,choice?['band']:['band','broll'])
      result.at(-1)!.spec.trigger=seg?.trigger??null
    }
    baseScene.push(result.at(-1))
    baseMeta.push({track:baseTrack,start,end,vocal,crowd,section,lyric,seg,cutIndex:i,voice,choice})
  }

  // Passada 2: cenas de cobertura (Plateia / Banda / B-roll) posicionadas ENTRE a troca das cenas de LipSync
  // (cobrindo a emenda entre dois cortes consecutivos do cantor, evitando cortes secos entre takes de IA).
  const round2=(v:number)=>Math.round(v*100)/100
  const canPlaceOn=(track:SceneDraft['track'],a:number,b:number)=>!result.some(r=>r.draft.track===track&&r.draft.start<b-.001&&r.draft.end>a+.001)
  let lastOverlayEnd=0
  let lastOverlayTrack:SceneDraft['track']|null=null
  let vocalBridgeCount=0
  let instrumentalBridgeCount=0

  // O público canta junto poucas vezes: uma por refrão, a partir do segundo (o primeiro apresenta a letra), no máximo três na música.
  const chorusOf:number[]=[]
  let choruses=0
  baseMeta.forEach((b,i)=>{
    const chorus=(b.vocal||b.crowd)&&['chorus','climax'].includes(b.seg?.trigger??'')
    if(chorus&&!(i>0&&chorusOf[i-1]>=0))choruses++
    chorusOf.push(chorus?choruses-1:-1)
  })
  const firstSung=Math.max(choruses>1?1:0,choruses-MAX_CROWD_SINGING)
  const sungChoruses=new Set<number>()
  // Onde a escuta ouviu o público junto, ele canta em cena, sem repetir a plateia em duas trocas seguidas; nos outros refrões, no máximo três vezes.
  const crowdHeard=(at:number)=>crowdJoins.some(t=>at>t.start-.5&&at<t.end+.5)
  const crowdMaySing=(i:number)=>crowdHeard(baseMeta[i].end)&&lastOverlayTrack!=='audience'||chorusOf[i]>=firstSung&&!sungChoruses.has(chorusOf[i])

  const placeBridge=(left:typeof baseMeta[number],right:typeof baseMeta[number],preferredTracks:SceneDraft['track'][],allowAudienceSinging:boolean,far=false)=>{
    const seam=left.end
    const leftDur=left.end-left.start
    const rightDur=right.end-right.start
    const halfBefore=Math.min(1.65,Math.max(.55,leftDur*.36))
    const halfAfter=Math.min(1.65,Math.max(.55,rightDur*.36))
    let a=round2(Math.max(0,seam-halfBefore))
    const b=round2(Math.min(p.duration,seam+halfAfter))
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
      const idea=crowdIdea(allowedFamilies,trigger,energy,':bridge:'+left.cutIndex,left.cutIndex)
      add('audience',idea.titlePt,a,b,`${idea.directorCuePt} ${idea.cameraHintPt}. Actual audience from the reference, facing stage; ${audienceCue(allowAudienceSinging)}`,audienceCam,['audience','stage'],idea.motionHintPt,section,'',allowAudienceSinging,allowed,true)
      audiencePlaced++
    }else if(track==='band'&&musicians.length){
      const m=musicians[(seed+vocalBridgeCount+left.cutIndex)%musicians.length]
      add('band','Acompanhamento · '+m.name,a,b,`Cinematic instrument detail and face of ${m.name}, playing naturally in their marked position, excluding the lead singer from the frame`,closeCam(m.id)??camera(n).id,['band','stage'],'Organic handheld sway breathing closely with the rhythm',section,'',false,allowed,true)
      result.at(-1)!.spec.trigger=right.seg?.trigger??left.seg?.trigger??null
    }else{
      addInsert('',a,b,camera(n).id,section,allowed,true,far)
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
      // A entrada do refrão é onde a luz explode: abre para o palco de longe.
      const far=!singing&&chorusOf[i]<0&&chorusOf[i+1]>=0&&canStageFar(left.end-1.65,left.end+1.65)
      if(far){
        if(placeBridge(left,right,['broll'],false,true)){takeStart=runStart=lastOverlayEnd;vocalBridgeCount++;continue}
      }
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
    }else if(config.audience&&!left.vocal&&!right.vocal&&!left.choice&&!right.choice&&i>0&&left.end-left.start>=3&&right.end-right.start>=3){
      // Em trechos instrumentais longos, insere reações silenciosas da plateia também sobre a troca de planos
      if(instrumentalBridgeCount%2===0){
        placeBridge(left,right,['audience'],false)
      }
      instrumentalBridgeCount++
    }
  }

  // Fallback para músicas muito curtas (1 único corte vocal sem emenda LipSync→LipSync): mantém reação da plateia na troca de saída do canto.
  // A reação de reserva nunca cobre um trecho que o usuário classificou como outra coisa.
  if(config.audience&&audiencePlaced===0&&!baseMeta.some(b=>b.track==='audience')){
    const vocalIdx=baseMeta.findIndex((b,idx)=>b.vocal&&idx<baseMeta.length-1&&!baseMeta[idx+1].choice)
    if(vocalIdx>=0){
      placeBridge(baseMeta[vocalIdx],baseMeta[vocalIdx+1],['audience'],false)
    }else if(baseMeta.length>=2&&!baseMeta[0].choice&&!baseMeta[1].choice){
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
  const specs=result.filter(s=>!gone.has(s)).flatMap((s):AutomaticSceneSpec[]=>{
    if(s.spec.overlay)return [s.spec]
    const span=visibleSpan(s.spec,covers)
    if(!span)return []
    // A abertura instrumental também pode mostrar gente, desde que a faixa esteja livre naquele trecho.
    const people:SceneDraft['track'][]=isOpeningScene(span)&&s.spec.track==='broll'?[...(config.withBand&&musicians.length?['band' as const]:[]),...(config.audience?['audience' as const]:[])]:[]
    const choices=[...s.spec.choices,...people.filter(t=>!result.some(r=>!gone.has(r)&&r.spec.track===t&&r.spec.start<span.end-.001))]
    const lyric=s.spec.lyric&&captionsInRange(cleanCaptions,span.start+.15,span.end-.15).map(c=>c.text).join(' ').trim()||s.spec.lyric
    return [{...s.spec,...span,lyric,choices}]
  })
  const inOrder=[...specs].sort((a,b)=>a.start-b.start)
  const sung=inOrder.filter(s=>s.track==='singer')
  const looks=singerShots(sung.map(s=>({trigger:s.trigger,together:singers.length>1&&!soloVoice(s.voice,layout)})),{seed:p.id,bpm:plan.bpm??null,withBand:config.withBand&&musicians.length>0&&!story,lightFromIdea:!!config.concept?.lighting?.trim(),crowd:showCameras(config)})
  sung.forEach((s,i)=>{
    const look=looks[i]
    s.angle=look.angle
    s.shot=sungShot(s,look,config,layout)
    if(story)return
    s.motion=look.movement
    s.role=look.purpose
    s.keys=s.keys.map(k=>k==='front'?SHOT_ANGLES[look.angle].photo:k)
  })
  // Também nas coberturas que a IA pode passar para a banda.
  const played=inOrder.filter(s=>s.choices.includes('band')),angles=spreadAngles('band',played.length,seed)
  const bandMoves=bandMovements(played.map(s=>({trigger:s.trigger})),{seed:p.id,bpm:plan.bpm??null})
  played.forEach((s,i)=>{
    s.angle=angles[i]
    if(s.track!=='band')return
    s.motion=bandMoves[i]!
    const m=musicians.find(e=>closeCamera(layout,e.name)===s.cameraId)
    if(m)s.shot=`${SHOT_ANGLES[angles[i]].shot}, focused strictly on ${m.name} playing their exact instrument at the assigned position, excluding the lead singer from the frame`
  })
  return specs.map(s=>composeScene(s,config,layout))
}

/** Solo marcado no editor chama quem toca aquele instrumento, na ordem de preferência. */
const SOLO_PLAYERS:[RegExp,RegExp[]][]=[
  [/^DRUM/,[/bater|drum|percuss/i]],[/^BASS/,[/baix|bass/i]],[/^(PIANO|KEYBOARD)/,[/piano|tecla|keyboard/i]],
  [/^ACOUSTIC_GUITAR/,[/viol[aã]o|acoustic/i,/guit/i]],[/^GUITAR/,[/guit/i,/viol[aã]o/i]],
]
function soloPlayer<T extends {name:string}>(musicians:T[],subtype:string|undefined):T|undefined{
  const patterns=SOLO_PLAYERS.find(([kind])=>kind.test(subtype?.toUpperCase()??''))?.[1]??[]
  for(const pattern of patterns){const found=musicians.find(m=>pattern.test(m.name));if(found)return found}
  return undefined
}

export function addDetailCameras(layout:StageLayout,audience:boolean){
  for(const e of layout.entities.filter(x=>x.kind==='musician'||x.kind==='singer'||x.kind==='prop'&&/microfone/i.test(x.name))){
    if(layout.cameras.length>=30)break
    const camName=stageDetailCameraName(e.name)
    if(layout.cameras.some(c=>c.name===camName))continue
    layout.cameras.push({id:randomUUID(),...detailCamera(e),locked:false,photoRefId:null})
  }
  if(audience&&layout.cameras.length<32&&!layout.cameras.some(c=>c.name==='Plateia · contra-plano'))layout.cameras.push({id:randomUUID(),name:'Plateia · contra-plano',position:{x:0,y:-2,z:1.7},target:{x:0,y:-9,z:1.3},fov:48,locked:false,photoRefId:null})
}
