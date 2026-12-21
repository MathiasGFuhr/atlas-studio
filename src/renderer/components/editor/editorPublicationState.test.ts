import { describe, expect, it } from 'vitest'
import { emptyProductionCenter, type ProductionCenterSnapshot } from '@shared/productionCenter'
import type { Project } from '@shared/types'
import {
  buildEditorPublicationDraft,
  formatCompactScheduledDate,
  hasUnsavedPublicationEdits,
  resolveEditorPublicationForm,
  resolvePrimaryThumbnailArtwork,
} from './editorPublicationState'

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'music-1',
    name: 'Reason for My Song',
    description: '',
    songLyrics: '',
    projectType: 'music',
    channelId: 'chan-1',
    projectFolderPath: 'D:/Music/Reason',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  }
}

function makeSnapshot(
  overrides: Partial<ProductionCenterSnapshot['data']> = {},
): ProductionCenterSnapshot {
  return {
    projectId: 'music-1',
    data: {
      ...emptyProductionCenter(),
      artworks: [],
      ...overrides,
    },
    flow: null,
    flowCandidates: [],
    editors: [],
    conversations: [],
    lipsyncCount: 0,
  }
}

describe('editorPublicationState', () => {
  it('resolveEditorPublicationForm prioriza o rascunho salvo e faz fallback para o vídeo agendado', () => {
    const fromCalendar = resolveEditorPublicationForm(
      makeSnapshot(),
      makeProject({
        scheduledVideoTitle: 'Título do Calendário',
        scheduledVideoDescription: 'Descrição do Calendário',
        scheduledDate: '2026-12-24',
      }),
    )
    expect(fromCalendar).toEqual({
      title: 'Título do Calendário',
      description: 'Descrição do Calendário',
      scheduledDate: '2026-12-24',
    })

    const fromDraft = resolveEditorPublicationForm(
      makeSnapshot({
        publication: {
          title: 'Título do Rascunho',
          description: 'Descrição do Rascunho',
          tags: 'gospel, worship',
          notes: 'nota',
        },
      }),
      makeProject({
        scheduledVideoTitle: 'Título antigo',
        scheduledDate: '2026-12-26',
      }),
    )
    expect(fromDraft).toEqual({
      title: 'Título do Rascunho',
      description: 'Descrição do Rascunho',
      scheduledDate: '2026-12-26',
    })
  })

  it('buildEditorPublicationDraft preserva tags e notas existentes da aba Publicação', () => {
    const draft = buildEditorPublicationDraft(
      { title: 'Antigo', description: 'Antiga', tags: 'Louvor, Worship', notes: 'Revisar links' },
      { title: 'Novo Título', description: 'Nova Descrição' },
    )
    expect(draft).toEqual({
      title: 'Novo Título',
      description: 'Nova Descrição',
      tags: 'Louvor, Worship',
      notes: 'Revisar links',
    })
  })

  it('hasUnsavedPublicationEdits detecta alterações em título, descrição ou data', () => {
    const base = { title: 'A', description: 'B', scheduledDate: '2026-12-24' }
    expect(hasUnsavedPublicationEdits(base, { ...base })).toBe(false)
    expect(hasUnsavedPublicationEdits({ ...base, title: 'A2' }, base)).toBe(true)
    expect(hasUnsavedPublicationEdits({ ...base, description: 'B2' }, base)).toBe(true)
    expect(hasUnsavedPublicationEdits({ ...base, scheduledDate: '2026-12-25' }, base)).toBe(true)
  })

  it('resolvePrimaryThumbnailArtwork retorna apenas a thumbnail principal existente', () => {
    const missing = makeSnapshot({
      primaryThumbnailId: 't1',
      artworks: [
        {
          id: 't1',
          kind: 'thumbnail',
          name: 'thumb.png',
          filePath: 'D:/thumb.png',
          width: 1280,
          height: 720,
          bytes: 100,
          sha256: 'abc',
          previewPath: '',
          createdAt: '',
          previewUrl: null,
          exists: false,
        },
      ],
    })
    expect(resolvePrimaryThumbnailArtwork(missing)).toBeNull()

    const ok = makeSnapshot({
      primaryThumbnailId: 't1',
      artworks: [
        {
          id: 't1',
          kind: 'thumbnail',
          name: 'thumb.png',
          filePath: 'D:/thumb.png',
          width: 1280,
          height: 720,
          bytes: 100,
          sha256: 'abc',
          previewPath: 'D:/preview.jpg',
          createdAt: '',
          previewUrl: 'atlas-media://preview',
          exists: true,
        },
      ],
    })
    expect(resolvePrimaryThumbnailArtwork(ok)?.id).toBe('t1')
  })

  it('formatCompactScheduledDate formata datas válidas em DD/MM', () => {
    expect(formatCompactScheduledDate('2026-12-24')).toBe('24/12')
    expect(formatCompactScheduledDate('2027-01-05')).toBe('05/01')
    expect(formatCompactScheduledDate('')).toBe('')
    expect(formatCompactScheduledDate('2026-02-31')).toBe('')
  })
})
