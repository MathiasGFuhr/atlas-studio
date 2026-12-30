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
    const html = render({ project: scheduled })
    expect(html).not.toContain('Sem clipe começado')
    expect(html).not.toContain('Pronto')
    expect(render({ project: scheduled, step: { stage: 'images', done: 1, total: 2 } })).toContain('Criando imagens · 1 de 2')
  })

  it('agendado já exportado oculta etapa pausada e mostra Pronto junto de Agendando', () => {
    const scheduled = { ...project, scheduledVideoId: 'v1', scheduledVideoStatus: 'agendando', scheduledDate: '2026-12-31' } as Project
    const html = render({
      project: scheduled,
      done: true,
      step: { stage: 'videos', done: 46, total: 48, halt: 'paused' },
    })
    expect(html).not.toContain('project-catalog-step')
    expect(html).not.toContain('Pausado nos vídeos')
    expect(html).toContain('Agendando')
    expect(html).toContain('Pronto')
  })

  it('não mostra etapa em vídeo pronto', () => {
    expect(render({ done: true, step: { stage: 'editing' } })).not.toContain('project-catalog-step')
  })

  it('mostra conferência e refação de imagens com defeito no card', () => {
    const checking = render({ step: { stage: 'images', activity: 'checking', done: 24, total: 33 } })
    expect(checking).toContain('Conferindo imagens · 24 de 33')
    expect(checking).toContain('aria-valuenow="24"')
    expect(checking).toContain('data-alert="false"')

    const redoing = render({ step: { stage: 'images', activity: 'redoing', redoing: 10, done: 23, total: 33 } })
    expect(redoing).toContain('Refazendo 10 imagens com defeito')
    expect(redoing).toContain('aria-valuenow="23"')
    expect(redoing).toContain('data-alert="false"')
  })

  it('mostra o que falta para publicar em vídeo exportado ainda não publicado e oferece atalho para Publicação', () => {
    const html = render({
      done: true,
      cover: { kind: 'scene', url: 'data:image/jpeg;base64,abc' },
      publication: { hasTitle: false, hasThumbnail: false },
    })
    expect(html).toContain('project-catalog-release')
    expect(html).toContain('Falta título, thumb e agendar')
    expect(html).toContain('Título')
    expect(html).toContain('Thumb')
    expect(html).toContain('Agendar')
    expect(html).toContain('href="/musica/projetos/a?aba=publication"')
    expect(html).toContain('Pronto')
  })

  it('mostra apenas o que falta quando parte da publicação já está pronta e some quando publicado ou completo', () => {
    const onlySchedule = render({
      done: true,
      cover: { kind: 'thumbnail', url: 'data:image/jpeg;base64,abc' },
      publication: { hasTitle: true, hasThumbnail: true },
    })
    expect(onlySchedule).toContain('Falta agendar')
    expect(onlySchedule).toContain('data-done="true"')

    const scheduledNoThumb = render({
      project: {
        ...project,
        scheduledVideoId: 'v1',
        scheduledVideoStatus: 'agendando',
        scheduledVideoTitle: 'Título pronto',
        scheduledDate: '2026-12-31',
      } as Project,
      done: true,
      publication: { hasTitle: true, hasThumbnail: false },
    })
    expect(scheduledNoThumb).toContain('Falta thumb')
    expect(scheduledNoThumb).toContain('Agendado')

    const published = render({
      project: {
        ...project,
        scheduledVideoId: 'v2',
        scheduledVideoStatus: 'publicado',
        scheduledDate: '2026-12-28',
      } as Project,
      done: true,
      publication: { hasTitle: false, hasThumbnail: false },
    })
    expect(published).not.toContain('project-catalog-release')
    expect(published).not.toContain('?aba=publication')
  })

  it('exibe botão para marcar como publicado em vídeos prontos ou agendados e oculta nos demais casos', () => {
    const withChannel = { ...project, channelId: 'artur' } as Project
    const onMarkPublished = () => {}

    const readyHtml = render({
      project: withChannel,
      done: true,
      publication: { hasTitle: false, hasThumbnail: true },
      onMarkPublished,
    })
    expect(readyHtml).toContain('project-catalog-publish-btn')
    expect(readyHtml).toContain('aria-label="Marcar Road como publicado"')
    expect(readyHtml).toContain('Publicado')

    const scheduledHtml = render({
      project: { ...withChannel, scheduledVideoId: 'v1', scheduledVideoStatus: 'agendando', scheduledDate: '2026-12-31' } as Project,
      done: false,
      onMarkPublished,
    })
    expect(scheduledHtml).toContain('project-catalog-publish-btn')

    const loadingHtml = render({
      project: withChannel,
      done: true,
      onMarkPublished,
      markingPublished: true,
    })
    expect(loadingHtml).toContain('disabled=""')

    // Em andamento, já publicado ou sem canal/vínculo não mostram o botão.
    expect(render({ project: withChannel, done: false, onMarkPublished })).not.toContain('project-catalog-publish-btn')
    expect(render({
      project: { ...withChannel, scheduledVideoId: 'v2', scheduledVideoStatus: 'publicado' } as Project,
      done: true,
      onMarkPublished,
    })).not.toContain('project-catalog-publish-btn')
    expect(render({ project: { ...project, channelId: null } as Project, done: true, onMarkPublished })).not.toContain('project-catalog-publish-btn')
  })
})
