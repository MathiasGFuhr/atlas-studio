import { describe, expect, it, vi } from 'vitest'
import type { MusicTrack } from '../../shared/musicAnalysis'
import type { PreviewCatalog } from '../../shared/atlasPreview/contracts'
import { importPreviewSourceTrack, importSongAsSource, upsertPreviewSource } from './atlasPreviewSources'

const existing = { id:'existing', name:'Outra música', channelName:null, tracks:[{id:'old',name:'Old',duration:120}] }
const newSource = { id:'new', name:'Novo clipe', channelName:'Daniel', tracks:[] }
const imported = {id:'track', projectId:'new', name:'Master', duration:180} as MusicTrack
const catalog: PreviewCatalog = { sources:[existing], previews:[] }

describe('Atlas Preview: criação e importação no próprio catálogo', () => {
  it('importar a música já cria o projeto do cantor com o nome dela', async () => {
    const importMusic = vi.fn().mockResolvedValue({ ...imported, projectId: 'novo' })
    const result = await importSongAsSource({ import: importMusic }, { id: 'canal-1', name: 'Daniel' })
    expect(importMusic).toHaveBeenCalledWith(null, 'canal-1')
    expect(result?.source).toEqual({ id: 'novo', name: 'Master', channelId: 'canal-1', channelName: 'Daniel', tracks: [{ id: 'track', name: 'Master', duration: 180 }] })
    expect(result?.trackId).toBe('track')
  })

  it('fechar o seletor de música não cria nada', async () => {
    expect(await importSongAsSource({ import: vi.fn().mockResolvedValue(null) }, null)).toBeNull()
  })

  it('imports a track in the selected project and returns its ID for automatic selection', async () => {
    const importMusic = vi.fn().mockResolvedValue(imported)
    const result = await importPreviewSourceTrack({import:importMusic}, newSource)
    expect(importMusic).toHaveBeenCalledWith('new')
    expect(result).toEqual({source:{...newSource,tracks:[{id:'track',name:'Master',duration:180}]},trackId:'track'})
    const next = upsertPreviewSource(upsertPreviewSource(catalog,newSource),result!.source)
    expect(next.sources).toEqual([result!.source,existing])
    expect(next.previews).toBe(catalog.previews)
  })

  it('keeps the project and existing tracks when the native picker is canceled', async () => {
    const source = {...newSource,tracks:[{id:'previous',name:'Previous',duration:90}]}
    const importMusic = vi.fn().mockResolvedValue(null)
    expect(await importPreviewSourceTrack({import:importMusic},source)).toBeNull()
    expect(source.tracks).toEqual([{id:'previous',name:'Previous',duration:90}])
    expect(importMusic).toHaveBeenCalledTimes(1)
  })

  it('preserves other tracks, avoids duplicate IDs, and rejects a track belonging to another project', async () => {
    const source = {...newSource,tracks:[{id:'track',name:'Old label',duration:10},{id:'another',name:'Another',duration:90}]}
    const importMusic = vi.fn().mockResolvedValueOnce(imported).mockResolvedValueOnce({...imported,projectId:'existing'})
    const result = await importPreviewSourceTrack({import:importMusic},source)
    expect(result?.source.tracks).toEqual([{id:'track',name:'Master',duration:180},{id:'another',name:'Another',duration:90}])
    await expect(importPreviewSourceTrack({import:importMusic},source)).rejects.toThrow('não pertence')
  })
})
