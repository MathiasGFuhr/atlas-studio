import { describe, expect, it } from 'vitest'
import type { Channel, Project } from '@shared/types'
import { groupProjectCatalog, matchesCatalogSearch, matchesProjectCatalogChannel, projectCatalogChannelId, projectCatalogGroupKey, projectCatalogPath } from './projectCatalogGroups'

const project = (id: string, patch: Partial<Project> = {}): Project => ({
  id, name: id, description: '', songLyrics: '', channelId: null, projectType: 'music',
  projectFolderPath: null, createdAt: '', updatedAt: '', ...patch,
})
const channel = (id: string, name: string): Channel => ({
  id, name, description: '', avatarPath: '', nicheId: null, youtubeUrl: '', color: '',
  active: true, folderPath: null, channelType: 'music', createdAt: '', updatedAt: '',
})

describe('project catalogue channel groups', () => {
  it('groups by stable ID, sorts by channel name and preserves the recency order in each group', () => {
    const projects = [
      project('first', {channelId:'b'}),
      project('second', {channelId:'a'}),
      project('third', {channelId:'b'}),
      project('no-channel'),
    ]
    const groups = groupProjectCatalog(projects, [channel('b','Maggie'), channel('a','Daniel')])
    expect(groups.map(group => [group.name, group.projects.map(p => p.id)])).toEqual([
      ['Daniel', ['second']], ['Maggie', ['first','third']], ['Sem cantor vinculado',['no-channel']],
    ])
    expect(groups.flatMap(g => g.projects)).toHaveLength(projects.length)
  })

  it('does not merge singers sharing a display name', () => {
    const groups = groupProjectCatalog([project('p1',{channelId:'a'}),project('p2',{channelId:'b'})],[channel('a','Same'),channel('b','Same')])
    expect(groups.map(g => g.key)).toEqual(['channel:a','channel:b'])
  })

  it('uses the publication channel only for a project lacking its own channel, consistent with filtering', () => {
    const legacy = project('legacy',{scheduledVideoId:'v',scheduledVideoChannelId:'a',scheduledVideoChannelName:'Daniel'})
    const own = project('own',{channelId:'b',scheduledVideoId:'v2',scheduledVideoChannelId:'a'})
    const stale = project('stale',{scheduledVideoChannelId:'a'})
    expect(projectCatalogChannelId(legacy)).toBe('a')
    expect(projectCatalogChannelId(own)).toBe('b')
    expect(projectCatalogChannelId(stale)).toBeNull()
    expect(matchesProjectCatalogChannel(legacy,'a')).toBe(true)
    expect(matchesProjectCatalogChannel(legacy,'__none')).toBe(false)
    expect(matchesProjectCatalogChannel(own,'a')).toBe(false)
    expect(matchesProjectCatalogChannel(stale,'__none')).toBe(true)
    expect(groupProjectCatalog([legacy, own, stale], []).map(group => group.projects.length)).toEqual([1,1,1])
  })

  it('retains orphaned channel projects and uses their existing name', () => {
    const groups = groupProjectCatalog([project('p',{channelId:'old',channelName:'Artista antigo'}),project('p2',{channelId:'unknown'})],[])
    expect(groups.map(g => g.name)).toContain('Artista antigo')
    expect(groups.map(g => g.name)).toContain('Canal não disponível')
  })
  it('includes every registered artist even when it has no projects, with its actual avatar', () => {
    const empty = {...channel('empty', 'Mara Ashrow'), avatarDataUrl: 'data:image/png;base64,abc'}
    const groups = groupProjectCatalog([project('p', {channelId:'a'})], [channel('a','Daniel'), empty])
    expect(groups.map(group => [group.key, group.projects.length])).toEqual([['channel:a',1],['channel:empty',0]])
    expect(groups[1]?.avatarDataUrl).toBe(empty.avatarDataUrl)
  })

  it('searches names without accents or case and preserves unique channel URLs', () => {
    expect(matchesCatalogSearch('livia', 'Lívia Serafim')).toBe(true)
    expect(matchesCatalogSearch('faithful', 'Faithful God')).toBe(true)
    expect(matchesCatalogSearch('maggie', 'Daniel')).toBe(false)
    expect(matchesCatalogSearch('  ', undefined)).toBe(true)
    const groupKey = projectCatalogGroupKey(project('p', {channelId:'a& b/+'}))
    expect(groupKey).toBe('channel:a& b/+')
    expect(new URL(projectCatalogPath(groupKey), 'https://atlas.test').searchParams.get('cantor')).toBe(groupKey)
    expect(projectCatalogPath()).toBe('/musica')
    expect(projectCatalogGroupKey(project('p'))).toBe('unassigned')
  })

})
