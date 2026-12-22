import { describe, expect, it } from 'vitest'
import type { Channel } from '@shared/types'
import type { PreviewCatalog } from '@shared/atlasPreview/contracts'
import { groupPreviewCatalog, previewCatalogGroupKey } from './atlasPreviewCatalogGroups'

const makeChannel = (id: string, name: string, avatarDataUrl: string | null = null): Channel =>
  ({
    id,
    name,
    channelType: 'music',
    avatarDataUrl,
  }) as Channel

describe('groupPreviewCatalog', () => {
  it('lists every registered music channel even before its first preview, sorted alphabetically in pt-BR', () => {
    const channels = [
      makeChannel('ch-2', 'Daniel de Jesus', 'data:image/png;base64,daniel'),
      makeChannel('ch-1', 'Artur Dornelles', 'data:image/png;base64,artur'),
    ]
    const catalog: PreviewCatalog = {
      sources: [
        { id: 'proj-1', name: 'Sem Palavras Bonitas', channelId: 'ch-2', channelName: 'Daniel de Jesus', tracks: [] },
      ],
      previews: [
        {
          id: 'prev-1',
          name: 'Sem Palavras Bonitas · Master',
          channelName: 'Daniel de Jesus',
          sourceProjectId: 'proj-1',
          sourceChannelId: 'ch-2',
          duration: 247.56,
          updatedAt: '2026-12-22T12:00:00.000Z',
          approvedRevision: null,
        },
      ],
    }

    const groups = groupPreviewCatalog(catalog, channels)
    expect(groups.map((g) => ({ key: g.key, name: g.name, previews: g.previews.length, sources: g.sources.length }))).toEqual([
      { key: 'channel:ch-1', name: 'Artur Dornelles', previews: 0, sources: 0 },
      { key: 'channel:ch-2', name: 'Daniel de Jesus', previews: 1, sources: 1 },
    ])
    expect(groups[1]?.avatarDataUrl).toBe('data:image/png;base64,daniel')
  })

  it('groups by channelId rather than display name so two artists with the same name never mix', () => {
    const channels = [
      makeChannel('ch-a', 'João Silva'),
      makeChannel('ch-b', 'João Silva'),
    ]
    const catalog: PreviewCatalog = {
      sources: [
        { id: 'proj-a', name: 'Clipe A', channelId: 'ch-a', channelName: 'João Silva', tracks: [] },
        { id: 'proj-b', name: 'Clipe B', channelId: 'ch-b', channelName: 'João Silva', tracks: [] },
      ],
      previews: [
        {
          id: 'prev-a',
          name: 'Clipe A · Faixa',
          channelName: 'João Silva',
          sourceProjectId: 'proj-a',
          sourceChannelId: 'ch-a',
          duration: 180,
          updatedAt: '2026-12-22T12:00:00.000Z',
          approvedRevision: null,
        },
        {
          id: 'prev-legacy-ambiguous',
          name: 'Legado ambíguo',
          channelName: 'João Silva',
          duration: 120,
          updatedAt: '2026-12-21T12:00:00.000Z',
          approvedRevision: null,
        },
      ],
    }

    const groups = groupPreviewCatalog(catalog, channels)
    expect(groups.map((g) => g.key)).toEqual(['channel:ch-a', 'channel:ch-b', 'unassigned'])
    expect(groups[0]?.previews.map((p) => p.id)).toEqual(['prev-a'])
    expect(groups[1]?.previews).toEqual([])
    expect(groups[2]?.previews.map((p) => p.id)).toEqual(['prev-legacy-ambiguous'])
  })

  it('resolves legacy previews via linked sourceProjectId or unique channel name and puts unassigned last', () => {
    const channels = [makeChannel('ch-daniel', 'Daniel de Jesus')]
    const catalog: PreviewCatalog = {
      sources: [
        { id: 'proj-linked', name: 'Show', channelId: 'ch-daniel', channelName: 'Daniel de Jesus', tracks: [] },
        { id: 'proj-orphan', name: 'Avulso', channelId: null, channelName: null, tracks: [] },
      ],
      previews: [
        {
          id: 'prev-via-source',
          name: 'Via source',
          channelName: null,
          sourceProjectId: 'proj-linked',
          duration: 200,
          updatedAt: '2026-12-22T13:00:00.000Z',
          approvedRevision: 2,
        },
        {
          id: 'prev-via-unique-name',
          name: 'Via nome único',
          channelName: 'daniel de jesus',
          duration: 190,
          updatedAt: '2026-12-22T12:00:00.000Z',
          approvedRevision: null,
        },
        {
          id: 'prev-deleted-channel',
          name: 'Canal removido',
          channelName: 'Antigo Artista',
          sourceChannelId: 'ch-deleted',
          duration: 150,
          updatedAt: '2026-12-22T11:00:00.000Z',
          approvedRevision: null,
        },
      ],
    }

    const groups = groupPreviewCatalog(catalog, channels)
    expect(groups.map((g) => g.key)).toEqual(['channel:ch-deleted', 'channel:ch-daniel', 'unassigned'])
    expect(groups[0]?.name).toBe('Antigo Artista')
    expect(groups[1]?.previews.map((p) => p.id)).toEqual(['prev-via-source', 'prev-via-unique-name'])
    expect(groups[2]?.name).toBe('Sem cantor vinculado')
    expect(groups[2]?.sources.map((s) => s.id)).toEqual(['proj-orphan'])
    expect(previewCatalogGroupKey('ch-daniel')).toBe('channel:ch-daniel')
    expect(previewCatalogGroupKey(null)).toBe('unassigned')
  })
})
