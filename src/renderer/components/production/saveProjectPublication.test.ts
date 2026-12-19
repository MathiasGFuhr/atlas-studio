import { describe, it } from 'vitest'
import assert from 'node:assert/strict'
import type { ChannelVideo, Project } from '@shared/types'
import { emptyProductionCenter, type ProductionCenterSnapshot, type ProductionPublicationDraft } from '@shared/productionCenter'
import { saveProjectPublication } from './saveProjectPublication'

const draft: ProductionPublicationDraft = {
  title: ' Born Is The King ', description: 'Descrição', tags: 'Christmas, Gospel', notes: 'Notas',
}
const date = '2026-12-24'
type Api = Parameters<typeof saveProjectPublication>[0]

function fixture(options: { linked?: boolean; published?: boolean; thumbnail?: boolean; missingFile?: boolean; channel?: boolean } = {}) {
  const calls: string[] = []
  const project: Project = {
    id: 'music-1', name: 'Born Is The King', description: '', songLyrics: '',
    projectType: 'music', channelId: options.channel === false ? null : 'maggie',
    projectFolderPath: 'D:/Music/Born', createdAt: '', updatedAt: '',
    scheduledVideoId: options.linked ? 'video-1' : null,
  }
  const video: ChannelVideo = {
    id: 'video-1', channelId: 'maggie', projectId: project.id, projectFolderPath: project.projectFolderPath,
    title: 'Old', description: '', thumbnailPath: 'old.jpg', scheduledDate: '2026-12-20',
    status: options.published ? 'publicado' : 'editando', scriptId: null, createdAt: '', updatedAt: '',
  }
  const snapshot: ProductionCenterSnapshot = {
    projectId: project.id, data: { ...emptyProductionCenter(), artworks: [] },
    flow: null, flowCandidates: [], editors: [], conversations: [], lipsyncCount: 0,
  }
  if (options.thumbnail) {
    snapshot.data.primaryThumbnailId = 'thumb-1'
    snapshot.data.artworks.push({
      id: 'thumb-1', kind: 'thumbnail', name: 'cover.jpg', filePath: 'D:/Music/Born/thumb.jpg',
      width: 1280, height: 720, bytes: 20, sha256: 'abc', previewPath: '', createdAt: '',
      previewUrl: null, exists: !options.missingFile,
    })
  }
  snapshot.data.primaryCoverId = 'cover-1'
  snapshot.data.artworks.push({
    id: 'cover-1', kind: 'cover', name: 'somvibe.jpg', filePath: 'D:/Music/Born/somvibe.jpg',
    width: 3000, height: 3000, bytes: 20, sha256: 'def', previewPath: '', createdAt: '',
    previewUrl: null, exists: true,
  })
  let failCopy = false
  const api: Api = {
    projects: {
      get: async id => { assert.equal(id, project.id); calls.push('get'); return project },
      productionMutate: async (id, action) => {
        assert.equal(id, project.id)
        assert.deepEqual(action, { kind: 'save_publication', publication: draft })
        calls.push('draft'); return snapshot
      },
    },
    videos: {
      create: async input => {
        assert.equal(input.projectId, project.id)
        assert.equal(input.channelId, 'maggie')
        assert.equal(input.publicationKind, 'video')
        assert.equal(input.status, 'agendando')
        assert.equal(input.title, draft.title.trim())
        calls.push('create'); project.scheduledVideoId = video.id
        Object.assign(video, input); return video
      },
      update: async (id, fields) => {
        assert.equal(id, video.id)
        assert.deepEqual(fields, { title: draft.title.trim(), description: draft.description, scheduledDate: date })
        calls.push('update'); Object.assign(video, fields); return video
      },
      setThumbnail: async (id, path) => {
        assert.equal(id, video.id)
        assert.equal(path, 'D:/Music/Born/thumb.jpg')
        calls.push('thumb')
        if (failCopy) throw new Error('copy failed')
        video.thumbnailPath = path
        return video
      },
    },
  }
  return { api, calls, video, snapshot, failCopy: (value: boolean) => { failCopy = value },
    save: () => saveProjectPublication(api, project.id, draft, date, () => calls.push('changed')) }
}

describe('saveProjectPublication', () => {
  it('creates an explicitly linked main video, saves the draft and applies the selected thumbnail', async () => {
    const f = fixture({ thumbnail: true })
    assert.equal(await f.save(), f.snapshot)
    assert.deepEqual(f.calls, ['get','draft','create','thumb','changed'])
    assert.equal(f.video.scheduledDate, date)
    assert.equal(f.snapshot.data.primaryCoverId, 'cover-1')
  })
  it('updates the existing publication without changing its published status or replacing an existing thumbnail unnecessarily', async () => {
    const f = fixture({ linked: true, published: true })
    await f.save()
    assert.deepEqual(f.calls, ['get','draft','update','changed'])
    assert.equal(f.video.status, 'publicado')
    assert.equal(f.video.thumbnailPath, 'old.jpg')
  })
  it('retries against the saved link after a thumbnail copy failure and never creates a second video', async () => {
    const f = fixture({ thumbnail: true })
    f.failCopy(true)
    await assert.rejects(f.save(), /data e os textos foram salvos/)
    f.failCopy(false)
    await f.save()
    assert.deepEqual(f.calls, ['get','draft','create','thumb','changed','get','draft','update','thumb','changed'])
  })
  it('does not modify the calendar for an invalid date, missing channel or missing selected artwork', async () => {
    const f = fixture()
    await assert.rejects(saveProjectPublication(f.api,'music-1',draft,'2026-02-31',()=>{}), /data válida/)
    assert.deepEqual(f.calls, [])
    const noChannel = fixture({ channel: false })
    await assert.rejects(noChannel.save(), /Vincule um cantor/)
    assert.deepEqual(noChannel.calls, ['get'])
    const missing = fixture({ thumbnail: true, missingFile: true })
    await assert.rejects(missing.save(), /thumbnail principal não foi encontrada/)
    assert.deepEqual(missing.calls, ['get','draft'])
  })
})
