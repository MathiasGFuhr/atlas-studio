import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { Project } from '@shared/types'
import { ProjectCatalogCard } from './ProjectCatalogCard'

const project = { id: 'a', name: 'Road', projectType: 'music', description: '', createdAt: '2026-12-21T12:00:00Z', updatedAt: '2026-12-21T12:00:00Z', projectFolderPath: null } as unknown as Project
const render = (props: Partial<Parameters<typeof ProjectCatalogCard>[0]>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ProjectCatalogCard, { project, ...props })))

describe('card do projeto', () => {
  it('diz a etapa, quanto falta e o progresso', () => {
    const html = render({ step: { stage: 'images', done: 11, total: 59 } })
    expect(html).toContain('Criando imagens · 11 de 59')
    expect(html).toContain('aria-valuenow="11"')
    expect(html).toContain('aria-current="step"')
    expect(html).not.toContain('Nenhuma pasta vinculada')
    expect(html).not.toContain('Em produção')
  })

  it('destaca quando precisa de alguém', () => {
    expect(render({ step: { stage: 'images', done: 1, total: 2, halt: 'paused' } })).toContain('data-alert="true"')
  })

  it('avisa que não há clipe e que o nome se repete', () => {
    const html = render({ sameName: true })
    expect(html).toContain('Sem clipe começado')
    expect(html).toContain('Criado em 21/12 · há outro projeto com este nome')
  })

  it('reconhece o show do Live Director sem montagem', () => {
    const html = render({ liveShow: true })
    expect(html).toContain('Show começado no Live Director')
    expect(html).not.toContain('Sem clipe começado')
  })

  it('agendado sem clipe no Atlas não diz que nada começou', () => {
    const scheduled = { ...project, scheduledVideoId: 'v1', scheduledVideoStatus: 'agendando', scheduledDate: '2027-01-14' } as Project
    expect(render({ project: scheduled })).not.toContain('Sem clipe começado')
    expect(render({ project: scheduled, step: { stage: 'images', done: 1, total: 2 } })).toContain('Criando imagens · 1 de 2')
  })

  it('não mostra etapa em vídeo pronto', () => {
    expect(render({ done: true, step: { stage: 'editing' } })).not.toContain('project-catalog-step')
  })
})
