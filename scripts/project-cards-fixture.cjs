const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { buildSync } = require('esbuild')

const fixture = String.raw`
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useParams, useNavigate } from 'react-router-dom'
import { ProjectsPage } from './src/renderer/pages/ProjectsPage'
import { ToastProvider } from './src/renderer/components/Toast'

const cover = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#40241d"/><rect width="320" height="115" fill="#d8a06e"/><path d="M0 180 120 80l75 100" fill="#683a2c"/><circle cx="232" cy="78" r="48" fill="#c18c63"/><path d="M164 180q68-122 135 0" fill="#211916"/><text x="12" y="41" font-family="sans-serif" font-size="25" font-weight="bold" fill="#1f1511">LIVE</text><text x="12" y="69" font-family="sans-serif" font-size="23" fill="#1f1511">SESSION</text></svg>')
const now = new Date().toISOString()
const pathPrefix = 'D:/Canais Youtube/Maggie Holloway/dezembro/'
const names = ['O Céu Não Atrasou', 'O Medo Não Mora Aqui', 'Fill This Place', 'You Can Have All My Voice', 'Reason for My Song', 'Faithful God', 'Born Is The King', 'O Deus de Milagres', 'O Milagre de Dezembro', 'TítuloMuitoComprido'.repeat(8), 'Próximo lançamento', 'Sem capa']
const projects = names.map((name, i) => ({
  id: 'p' + i, name, description: i === 5 ? 'Estilo de apresentação: Show ao vivo. Formato editorial: Performance musical.' : '',
  projectType: 'music', songLyrics: '', channelId: i % 2 ? 'daniel' : 'maggie',
  channelName: i % 2 ? 'Daniel de Jesus' : 'Maggie Holloway',
  projectFolderPath: i === 11 ? null : pathPrefix + name,
  trackCount: i >= 8 ? 0 : 1, createdAt: now, updatedAt: now,
  ...(i === 8 ? { scheduledVideoId: 'v8', scheduledDate: '2026-12-16', scheduledVideoStatus: 'publicado',
    scheduledVideoTitle: 'O Deus de Ontem Continua Presente | Daniel de Jesus',
    scheduledVideoDescription: 'Uma descrição extensa '.repeat(100), scheduledVideoThumbnailDataUrl: cover } : {}),
  ...(i === 10 ? { scheduledVideoId: 'v10', scheduledDate: '2026-12-25',
    scheduledVideoStatus: 'agendando', scheduledVideoThumbnailDataUrl: cover } : {}),
  ...(i === 11 ? { scheduledVideoId: 'v11', scheduledDate: '2026-12-26',
    scheduledVideoStatus: 'editando', scheduledVideoThumbnailDataUrl: 'data:image/png;base64,broken' } : {})
}))
projects.push(
  {...projects[0], id:'p12', name:'Projeto sem cantor', channelId:null, channelName:null},
  {...projects[0], id:'p13', name:'Publicação antiga', channelId:null, channelName:null, scheduledVideoId:'v13', scheduledVideoChannelId:'daniel', scheduledVideoChannelName:'Daniel de Jesus'},
  {...projects[0], id:'p14', name:'Projeto de canal removido', channelId:'old', channelName:'Artista antigo'},
)
const channels = [
  { id: 'daniel', name: 'Daniel de Jesus', avatarDataUrl: cover, color: '#ff5a36' }, { id: 'maggie', name: 'Maggie Holloway', avatarDataUrl: cover, color: '#bdb2ad' },
  { id: 'long', name: 'Um canal com um nome muito extenso para validar a responsividade dos seletores '.repeat(5), avatarDataUrl: 'data:image/png;base64,broken', color:'#ff5a36' }
]
window.testCreated = []
window.testRemoved = []
window.testPublished = []
window.catalogRequests = []
window.catalogThumbnailReady = false
window.catalogActivityRequests = 0
window.catalogActivityState = {
  p0: {lipsync:{running:2,queued:3}},
  p2: {images:{running:3,queued:4}},
  p4: {lipsync:{running:1,queued:0},images:{running:2,queued:0},videos:{running:0,queued:2}},
  p8: {images:{running:0,queued:1}},
  p1: {videos:{running:1,queued:0}}
}
const concept = 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#473d59"/><rect width="320" height="24" y="156" fill="#d8a06e"/></svg>')

window.atlas = {
  projects: {
    list: async () => [...projects],
    get: async id => projects.find(p => p.id === id) ?? null,
    clipStates: async () => ({
      p0: {previewId:'a',liveShow:false,exported:false,step:{stage:'images',done:11,total:59}},
      p2: {previewId:'b',liveShow:false,exported:false,step:{stage:'references',done:1,total:4}},
      p4: {previewId:'c',liveShow:false,exported:false,step:{stage:'images',done:37,total:37,halt:'review'}},
      p6: {previewId:'d',liveShow:false,exported:false,step:{stage:'videos',done:59,total:60,halt:'paused'}},
      p7: {previewId:'g',liveShow:false,exported:true,publication:{hasTitle:false,hasThumbnail:false}},
      p8: {previewId:null,liveShow:false,exported:true,publication:{hasTitle:true,hasThumbnail:true}},
      p10: {previewId:'e',liveShow:false,exported:true,step:{stage:'videos',done:46,total:48,halt:'paused'},publication:{hasTitle:true,hasThumbnail:true}},
    }),
    catalogActivity: async () => { window.catalogActivityRequests++; return window.catalogActivityState },
    catalogCovers: async ids => {
      window.catalogRequests.push(ids)
      return Object.fromEntries(ids.map(id => {
        const project = projects.find(p=>p.id===id)
        if (id==='p2') return [id,window.catalogThumbnailReady ? {kind:'thumbnail',url:cover} : {kind:'scenario',url:concept}]
        if (id==='p4') return [id,{kind:'outfit',url:concept}]
        if (id==='p0') return [id,{kind:'singer',url:concept}]
        if (project?.scheduledVideoThumbnailDataUrl?.includes('svg')) return [id,{kind:'thumbnail',url:project.scheduledVideoThumbnailDataUrl}]
        return [id,null]
      }))
    },

    removalItems: async id => id === 'p10' ? [{label:'Atlas Preview',value:'Montagem do lançamento'}] : [],
    remove: async (id, options) => {
      if (window.removeError) throw new Error(window.removeError)
      window.testRemoved.push({ id, ...options })
      projects.splice(projects.findIndex(p => p.id === id), 1)
      return true
    },
    create: async input => {
      window.testCreated.push(input)
      const project = {...input,id:'new-project',songLyrics:'',createdAt:now,updatedAt:now,projectFolderPath:null,channelName:channels.find(c=>c.id===input.channelId)?.name}
      projects.push(project)
      return project
    }
  },
  videos: {
    create: async input => {
      const id = 'v-created-' + (window.testPublished.length + 1)
      window.testPublished.push({ kind: 'create', id, ...input })
      const project = projects.find(p => p.id === input.projectId)
      if (project) {
        project.scheduledVideoId = id
        project.scheduledVideoStatus = input.status
        project.scheduledDate = input.scheduledDate
        project.scheduledVideoTitle = input.title
        project.scheduledVideoChannelId = input.channelId
        project.scheduledVideoChannelName = channels.find(c => c.id === input.channelId)?.name ?? null
      }
      return { id, ...input, thumbnailPath: '', thumbnailDataUrl: null, scriptId: null, createdAt: now, updatedAt: now }
    },
    update: async (id, patch) => {
      window.testPublished.push({ kind: 'update', id, ...patch })
      const project = projects.find(p => p.scheduledVideoId === id)
      if (project && patch.status) project.scheduledVideoStatus = patch.status
      return { id, channelId: project?.channelId ?? 'daniel', title: project?.scheduledVideoTitle ?? project?.name ?? '', description: '', thumbnailPath: '', thumbnailDataUrl: null, scheduledDate: project?.scheduledDate ?? '2026-12-30', status: patch.status ?? 'publicado', scriptId: null, projectId: project?.id ?? null, projectFolderPath: project?.projectFolderPath ?? null, publicationKind: 'video', createdAt: now, updatedAt: now }
    }
  },
  channels: { list: async () => channels },
  // Novo projeto de música é só escolher o arquivo: o nome dele vira o do projeto.
  music: {
    import: async (_projectId, channelId) => {
      window.testCreated.push({ channelId })
      projects.push({ id:'new-project', name:'Primeira música', description:'', projectType:'music', songLyrics:'', channelId, channelName:channels.find(c=>c.id===channelId)?.name, projectFolderPath:null, trackCount:1, createdAt:now, updatedAt:now })
      return { id:'new-track', projectId:'new-project', name:'Primeira música', duration:200 }
    }
  }
}
function Detail() { const navigate=useNavigate();return <><main data-testid="detail">{useParams().id}</main><button data-testid="detail-back" onClick={()=>navigate(-1)}>Voltar</button></> }
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/musica']}><ToastProvider><Routes>
  <Route path="/musica" element={<ProjectsPage projectType="music"/>}/>
  <Route path="/musica/projetos/:id" element={<Detail/>}/>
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
