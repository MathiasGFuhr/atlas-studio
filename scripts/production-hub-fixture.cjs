const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { buildSync } = require('esbuild')

const fixture = String.raw`
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ProjectDetailPage } from './src/renderer/pages/ProjectDetailPage'
import { EditorProjectsPage } from './src/renderer/pages/EditorProjectsPage'
import { ToastProvider } from './src/renderer/components/Toast'
import { OwnerStationAccessProvider } from './src/renderer/hooks/useOwnerStationAccess'
import { emptyProductionCenter } from './src/shared/productionCenter'
import { notifyVideosChanged } from './src/renderer/lib/videoEvents'
const date = '2026-12-18T14:10:00.000Z'
const now = new Date()
const calendarYm = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0')
const calendarDay = (day) => calendarYm + '-' + String(day).padStart(2, '0')
const calendarDays = [10, 11, 12, 13, 14].filter((day) => day !== now.getDate())
window.testCalendarDates = {
  existingVideo: calendarDay(calendarDays[0]),
  existingShort: calendarDay(calendarDays[1]),
  pickDate: calendarDay(calendarDays[2]),
  updatedDate: calendarDay(calendarDays[3]),
}
const project = {id:'music-1',name:'O Céu Não Atrasou',channelId:'daniel',channelName:'Daniel de Jesus',projectType:'music',description:'',songLyrics:'',projectFolderPath:'D:/Canais Youtube/Daniel de Jesus/Novas Dezembro/O Céu Não Atrasou',folderExists:true,createdAt:date,updatedAt:date}
const tracks = [{id:'track-1',name:project.name,duration:215.96,cuts:Array.from({length:20},(_,i)=>({id:String(i)}))}]
const snapshot = {projectId:project.id,data:{...emptyProductionCenter(),editorProjectId:'editor-1',conversationLinks:[{id:'c1',name:'Gemini',provider:'Gemini',url:'https://gemini.google.com/app/mock',createdAt:date}]},flow:{id:'flow-1',name:project.name,total:20,completed:20,images:20,videos:0,active:0,failed:0,waitingApproval:0,paused:false},flowCandidates:[],editors:[{id:'editor-1',name:'Atlas Preview · '+project.name+' · 54b3886d R32 V1',timelineVersion:1,updatedAt:date,exported:false}],lipsyncCount:20,conversations:[]}
window.testOpens = []
window.testUpdates = []
window.testCopied = []
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text)=>{window.testCopied.push(text)}}})
window.testSetFolder = (folder,exists)=>{project.projectFolderPath=folder;project.folderExists=exists;notifyVideosChanged()}
window.publicationCalls = []
window.publicationSnapshot = snapshot
window.testNamedArtworks = []
window.testAutoScans = 0
window.testQuickPromptTabs = [{id:'tab-thumb',name:'prompt Thumb',sortOrder:0,createdAt:date,updatedAt:date}]
window.testQuickPrompts = [{id:'qp-thumb',name:'DIREÇÃO MASTER — THUMBNAILS MUSICAIS COM CONCEITO E IDENTIDADE',category:'prompt Thumb',text:'# DIREÇÃO MASTER — THUMBNAILS MUSICAIS\nVERSÃO 4.0',tabId:'tab-thumb',projectId:null,isPublic:true,createdAt:date,updatedAt:date}]
let video = null
function reflectPublication() {
  Object.assign(project,{scheduledVideoId:video.id,scheduledVideoChannelId:video.channelId,scheduledVideoChannelName:project.channelName,scheduledDate:video.scheduledDate,scheduledVideoTitle:video.title,scheduledVideoDescription:video.description,scheduledVideoStatus:video.status})
}
window.atlas = {
  workspace:{getOwnerStationAccess:async()=>({allowed:true})},
  projects:{
    removalItems:async()=>[{label:'Atlas Preview',value:'Montagem do projeto'}],
    get:async()=>structuredClone(project),
    clipStates:async()=>({'music-1':{previewId:'preview-1',liveShow:false,exported:false}}),
    update:async(id,patch)=>{
      if(id!==project.id)throw Error('wrong project')
      window.testUpdates.push(structuredClone(patch));Object.assign(project,patch)
      return structuredClone(project)
    },
    productionGet:async(id,syncNamedArtworks)=>{
      if(id!==project.id)throw Error('wrong project')
      if(syncNamedArtworks&&project.folderExists){
        window.testAutoScans++
        for(const item of window.testNamedArtworks){
          if(snapshot.data.artworks.some(a=>a.id===item.id))continue
          snapshot.data.artworks.push(item)
          const key=item.kind==='thumbnail'?'primaryThumbnailId':'primaryCoverId'
          if(!snapshot.data[key])snapshot.data[key]=item.id
        }
      }
      return structuredClone(snapshot)
    },
    releaseGet:async(id)=>structuredClone(window.testRelease??{projectId:id,songName:project.name,artistName:'Daniel de Jesus',hasLyrics:Boolean(project.songLyrics.trim()),profile:null,genres:[],lyricsSource:project.songLyrics.trim()?{origin:'official',source:'letra cadastrada no projeto'}:null,learning:{approved:[],rejected:[],results:[],resultsNote:null},stage:null,stageKind:null,research:null,texts:null,links:[],references:[],thumbReferences:[],art:[]}),
    releaseSelectTitle:async(_id,title)=>{
      (window.testSelectedTitles??=[]).push(title)
      if(window.testRelease?.texts)window.testRelease.texts.selectedTitle=title
      return structuredClone(window.testRelease)
    },
    releaseGenres:async(_id,genres)=>{(window.testGenres??=[]).push(genres);if(window.testRelease)window.testRelease.genres=genres;return structuredClone(window.testRelease)},
    releaseArt:async(id,request)=>{(window.testArtRequests??=[]).push(request);return structuredClone(window.testRelease)},
    openFolder:async(id)=>{window.testOpens.push(id)},
    productionMutate:async(id,action)=>{
      if(id!==project.id)throw Error('wrong project')
      if(action.kind==='save_publication')snapshot.data.publication=structuredClone(action.publication)
      if(action.kind==='select_artwork'){
        const art=snapshot.data.artworks.find(a=>a.id===action.id)
        if(!art)throw Error('missing artwork')
        snapshot.data[art.kind==='thumbnail'?'primaryThumbnailId':'primaryCoverId']=art.id
      }
      return structuredClone(snapshot)
    },
    productionImportArt:async(id,kind,files)=>{
      if(id!==project.id)throw Error('wrong project')
      const arts=files.map((file,i)=>({id:kind+'-'+i,kind,name:file.split('/').pop(),width:kind==='thumbnail'?1280:3000,height:kind==='thumbnail'?720:3000,filePath:file,exists:true,previewUrl:null}))
      snapshot.data.artworks.push(...arts)
      const key=kind==='thumbnail'?'primaryThumbnailId':'primaryCoverId'
      if(!snapshot.data[key])snapshot.data[key]=arts[0].id
      return structuredClone(snapshot)
    }
  },
  dialog:{selectImages:async(options)=>options.title.includes('thumbnails')?['D:/thumb-1.jpg','D:/thumb-2.jpg']:['D:/somvibe.jpg']},
  videos:{
    list:async(filters)=>{
      const base = [
        {id:'vid-existing-1',channelId:'daniel',title:'Graça Que Alcança',description:'',thumbnailPath:'',scheduledDate:window.testCalendarDates.existingVideo,status:'agendando',publicationKind:'video',scriptId:null,projectId:'other-proj',projectFolderPath:null,titleScore:null,createdAt:date,updatedAt:date},
        {id:'vid-existing-2',channelId:'daniel',title:'Refrão Acústico · Corte',description:'',thumbnailPath:'',scheduledDate:window.testCalendarDates.existingShort,status:'editando',publicationKind:'short',scriptId:null,projectId:null,projectFolderPath:null,titleScore:null,createdAt:date,updatedAt:date},
        ...(video ? [structuredClone(video)] : []),
      ]
      return base.filter(v => (!filters?.channelId || v.channelId === filters.channelId) && (!filters?.from || v.scheduledDate >= filters.from) && (!filters?.to || v.scheduledDate <= filters.to))
    },
    create:async(input)=>{
      if(video||input.projectId!==project.id||input.channelId!==project.channelId||input.publicationKind!=='video')throw Error('invalid or duplicate video')
      video={...input,id:'video-1'}
      window.publicationCalls.push(['create',structuredClone(input)])
      reflectPublication();return structuredClone(video)
    },
    update:async(id,patch)=>{
      if(id!==video?.id)throw Error('wrong video')
      Object.assign(video,patch);window.publicationCalls.push(['update',structuredClone(patch)])
      reflectPublication();return structuredClone(video)
    },
    setThumbnail:async(id,path)=>{
      if(id!==video?.id)throw Error('wrong video')
      video.thumbnailPath=path;window.publicationCalls.push(['thumbnail',path]);return structuredClone(video)
    }
  },
  channels:{list:async()=>[{id:'daniel',name:'Daniel de Jesus'}]},
  editor:{list:async()=>[['editor-1','daniel','Daniel de Jesus'],['editor-2','livia','Livia Serafim']].map(([id,channelId,channelName])=>({id,name:id,channelId,channelName,musicProjectId:null,duration:200,coverUrl:null,timeline:{aspect:'16:9'},createdAt:date,updatedAt:date}))},
  quickPrompts:{
    list:async()=>structuredClone(window.testQuickPrompts),
    listTabs:async()=>structuredClone(window.testQuickPromptTabs),
    listShared:async()=>({configured:true,authorId:'u-1',items:[]}),
  },
  music:{list:async()=>tracks}, system:{openPath:async(path)=>{window.testOpens.push(path)}}
}
function Target(){const loc=useLocation();return <main data-route={loc.pathname+loc.search}/>}
function Go(){const navigate=useNavigate();window.testGo=path=>navigate(path);return null}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/musica/projetos/music-1']}><ToastProvider><OwnerStationAccessProvider><Go/><Routes>
  <Route path="/musica/projetos/:id" element={<ProjectDetailPage projectType="music"/>}/>
  <Route path="/editor" element={<><Target/><EditorProjectsPage/></>}/>
  <Route path="*" element={<Target/>}/>
</Routes></OwnerStationAccessProvider></ToastProvider></MemoryRouter>)
`

function buildFixture(root, tmp) {
  const styles = fs.readdirSync(path.join(root, 'dist', 'assets'))
    .filter(file => file.endsWith('.css'))
    .map(file => '<link rel="stylesheet" href="' + pathToFileURL(path.join(root, 'dist', 'assets', file)).href + '">')
    .join('\n')
  if (!styles) throw new Error('Production stylesheet not found; run npm run build first.')
  buildSync({
    absWorkingDir: root, stdin: { contents: fixture, resolveDir: root, loader: 'tsx' },
    bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    alias: { '@': path.join(root, 'src', 'renderer'), '@shared': path.join(root, 'src', 'shared'), '@mocks': path.join(root, 'mocks') },
    loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    outfile: path.join(tmp, 'fixture.js'),
  })
  const file = path.join(tmp, 'index.html')
  fs.writeFileSync(file, '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' + styles +
    '<style>html,body,#root{height:100%;width:100%;overflow:hidden;margin:0}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>')
  return file
}

module.exports = { buildFixture }
