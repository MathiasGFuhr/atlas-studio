const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { buildSync } = require('esbuild')

const fixture = String.raw`
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ProjectDetailPage } from './src/renderer/pages/ProjectDetailPage'
import { ToastProvider } from './src/renderer/components/Toast'
import { emptyProductionCenter } from './src/shared/productionCenter'
const date = '2026-12-18T14:10:00.000Z'
const project = {id:'music-1',name:'O Céu Não Atrasou',channelId:'daniel',channelName:'Daniel de Jesus',projectType:'music',description:'',songLyrics:'',projectFolderPath:'D:/Canais Youtube/Daniel de Jesus/Novas Dezembro/O Céu Não Atrasou',folderExists:true,createdAt:date,updatedAt:date}
const tracks = [{id:'track-1',name:project.name,duration:215.96,cuts:Array.from({length:20},(_,i)=>({id:String(i)}))}]
const snapshot = {projectId:project.id,data:{...emptyProductionCenter(),editorProjectId:'editor-1',conversationLinks:[{id:'c1',name:'Gemini',provider:'Gemini',url:'https://gemini.google.com/app/mock',createdAt:date}]},flow:{id:'flow-1',name:project.name,total:20,completed:20,images:20,videos:0,active:0,failed:0,waitingApproval:0,paused:false},flowCandidates:[],editors:[{id:'editor-1',name:project.name,timelineVersion:1,updatedAt:date,exported:false}],lipsyncCount:20,conversations:[]}
window.testOpens = []
window.atlas = {
  projects:{get:async()=>project, productionGet:async()=>snapshot, openFolder:async(id)=>{window.testOpens.push(id)}},
  channels:{list:async()=>[{id:'daniel',name:'Daniel de Jesus'}]},
  music:{list:async()=>tracks}, system:{openPath:async(path)=>{window.testOpens.push(path)}}
}
function Target(){const loc=useLocation(),navigate=useNavigate();return <main data-route={loc.pathname+loc.search}><button onClick={()=>navigate('/musica/projetos/music-1')}>Voltar ao teste</button></main>}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/musica/projetos/music-1']}><ToastProvider><Routes>
  <Route path="/musica/projetos/:id" element={<ProjectDetailPage projectType="music"/>}/>
  <Route path="*" element={<Target/>}/>
</Routes></ToastProvider></MemoryRouter>)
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
