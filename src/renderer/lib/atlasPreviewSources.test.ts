import { describe, expect, it, vi } from 'vitest'
import type { Project } from '../../shared/types'
import type { MusicTrack } from '../../shared/musicAnalysis'
import type { PreviewCatalog } from '../../shared/atlasPreview/contracts'
import { createPreviewSource, importPreviewSourceTrack, upsertPreviewSource } from './atlasPreviewSources'

const existing = { id:'existing', name:'Outra música', channelName:null, tracks:[{id:'old',name:'Old',duration:120}] }
const newSource = { id:'new', name:'Novo clipe', channelName:'Daniel', tracks:[] }
const imported = {id:'track', projectId:'new', name:'Master', duration:180} as MusicTrack
const catalog: PreviewCatalog = { sources:[existing], previews:[] }

describe('Atlas Preview: criação e importação no próprio catálogo', () => {
  it('creates a standard music project linked to the selected artist and adds it without a track', async () => {
    const create = vi.fn().mockResolvedValue({id:'new',name:'Novo clipe',channelName:'Daniel'} as Project)
    const source = await createPreviewSource({create}, '  Novo clipe  ', 'artist')
    expect(create).toHaveBeenCalledWith({name:'Novo clipe',projectType:'music',workspace:'music',channelId:'artist'})
    expect(source).toEqual(newSource)
    expect(upsertPreviewSource(catalog,source).sources).toEqual([newSource,existing])
  })

  it('rejects an empty name and allows a project without a channel', async () => {
    const create = vi.fn().mockResolvedValue({id:'new',name:'Novo clipe'} as Project)
    await expect(createPreviewSource({create}, '  ', '')).rejects.toThrow('Informe o nome')
    expect(create).not.toHaveBeenCalled()
    const source = await createPreviewSource({create}, 'Novo clipe', '')
    expect(create).toHaveBeenCalledWith(expect.objectContaining({channelId:null}))
    expect(source.channelName).toBeNull()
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
