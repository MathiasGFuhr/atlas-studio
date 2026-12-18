import { describe, expect, it } from 'vitest'
import { emptyProductionCenter, type ProductionCenterSnapshot } from '@shared/productionCenter'
import type { MusicTrack } from '@shared/musicAnalysis'
import type { Project } from '@shared/types'
import { buildProductionOverview } from './productionOverviewModel'

const project = {id:'p1', name:'O Céu Não Atrasou', channelId:'c1', channelName:'Daniel de Jesus'} as Project
const tracks = [{ id:'track', duration:215.96, cuts:[{ id:'cut' }] }] as MusicTrack[]
const flow = { id:'f1', name:'Flow', total:20, completed:20, images:20, videos:0, active:0, failed:0, waitingApproval:0, paused:false }
const editor = { id:'e1', name:project.name, timelineVersion:3, updatedAt:'2026-12-18', exported:false }
const snapshot: ProductionCenterSnapshot = {
  projectId:'p1', data:{...emptyProductionCenter(), artworks:[]}, flow, editors:[editor], flowCandidates:[], lipsyncCount:20, conversations:[]
}
describe('Visão geral de produção', () => {
  it('recomenda continuar a montagem, sem pular a edição para preparar artes', () => {
    const model = buildProductionOverview(project, tracks, snapshot)
    expect(model.next).toMatchObject({ tab:'editor', label:'Continuar edição' })
    expect(model.stages.find(s=>s.tab==='flow')).toMatchObject({status:'Concluído', tone:'ready'})
    expect(model.stages.find(s=>s.tab==='lipsync')?.tone).not.toBe('ready')
    expect(model.finishing[0]?.status).toBe('A preparar')
    expect(model.thumbUrl).toBeNull()
  })
  it('não marca Flow concluído com aprovação, pausa, falha ou geração pendente', () => {
    for (const patch of [{failed:1}, {waitingApproval:1}, {paused:true}, {active:1}, {total:0}]) {
      const model = buildProductionOverview(project, tracks, {...snapshot,flow:{...flow,...patch}})
      expect(model.stages.find(s=>s.tab==='flow')?.tone).not.toBe('ready')
    }
    expect(buildProductionOverview(project, tracks, {...snapshot,flow:{...flow,waitingApproval:1}}).next.tab).toBe('flow')
  })
  it('orienta um projeto novo e não considera todas as faixas cortadas quando apenas uma está preparada', () => {
    expect(buildProductionOverview(project, [], {...snapshot, flow:null, editors:[]}).next.label).toBe('Importar música')
    expect(buildProductionOverview(project, [...tracks, {...tracks[0]!,cuts:[]}], snapshot).next.label).toBe('Preparar cortes')
  })
  it('só apresenta LipSync como concluído com tarefas efetivamente finalizadas', () => {
    expect(buildProductionOverview(project, tracks, {...snapshot,editors:[]}, {done:20,total:20,active:false,hasError:false}).next.tab).toBe('editor')
    const failing = buildProductionOverview(project, tracks, snapshot, {done:19,total:20,active:true,hasError:true})
    expect(failing.stages.find(s=>s.tab==='lipsync')).toMatchObject({tone:'attention',status:'Revisar falhas'})
  })
  it('recomenda as artes após exportação e preserva o estado publicado', () => {
    expect(buildProductionOverview(project, tracks, {...snapshot, editors:[{...editor,exported:true}]}).next.tab).toBe('materials')
    const published = buildProductionOverview({...project,scheduledVideoStatus:'publicado',scheduledDate:'2026-12-18'}, tracks, snapshot)
    expect(published.next.label).toBe('Ver publicação')
    expect(published.finishing[1]).toMatchObject({tone:'ready',status:'Publicado',detail:'Calendário · 18/12/2026'})
  })
})
