import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getDb, initDatabase } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { emptyProductionCenter } from '../../../shared/productionCenter'
import { readProjectsPublicationReadiness } from './projectPublicationReadiness'

let root: string
beforeAll(async () => {
  await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!)
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-pub-readiness-'))
})
afterAll(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true })
})

function makeDir(name: string): string {
  const dir = path.join(root, name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function makeImage(dir: string, name: string): string {
  const file = path.join(dir, name)
  fs.writeFileSync(file, 'fake-image-bytes')
  return file
}

function setSetting(key: string, value: unknown): void {
  getDb()
    .prepare('INSERT INTO app_settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value))
}

describe('prontidão de publicação dos projetos musicais', () => {
  it('identifica projeto exportado sem título, sem thumb e com candidatos aguardando escolha', () => {
    const dir = makeDir('sem-nada')
    makeImage(dir, 'cenario.png') // referência de cena não é thumbnail
    const p = projectRepository.create({ name: 'The Rest of the Road', projectType: 'music', projectFolderPath: dir })

    const before = readProjectsPublicationReadiness(new Set([p.id]))
    expect(before[p.id]).toEqual({ hasTitle: false, hasThumbnail: false })

    const flowDir = makeDir('flow-videos-candidates')
    const generatedThumb = makeImage(flowDir, 'flow-thumb-1.png')
    setSetting('release_package:v1:' + p.id, {
      texts: { titles: [{ title: 'The Rest of the Road | Official Video', angle: 'direto', reason: 'claro' }] },
      art: [{ kind: 'thumbnail', status: 'ready', filePath: generatedThumb }],
    })

    const withPackage = readProjectsPublicationReadiness(new Set([p.id]))
    expect(withPackage[p.id]).toEqual({ hasTitle: true, hasThumbnail: false, hasThumbCandidates: true })
  })

  it('reconhece título salvo no rascunho e thumbnail na biblioteca de artes ou na pasta do projeto', () => {
    const dirLibrary = makeDir('com-biblioteca')
    const pLib = projectRepository.create({ name: 'Com Biblioteca', projectType: 'music', projectFolderPath: dirLibrary })
    const thumbFile = makeImage(dirLibrary, 'chosen-thumb.jpg')
    const data = emptyProductionCenter()
    data.publication.title = 'Título pronto no rascunho'
    data.primaryThumbnailId = 't1'
    data.artworks = [
      {
        id: 't1',
        kind: 'thumbnail',
        name: 'chosen-thumb.jpg',
        filePath: thumbFile,
        previewPath: thumbFile,
        width: 1280,
        height: 720,
        bytes: 16,
        sha256: 'abc',
        createdAt: new Date().toISOString(),
      },
    ]
    setSetting('production_center:v1:' + pLib.id, data)

    const dirFolder = makeDir('com-thumb-pasta')
    makeImage(dirFolder, 'thumb.png')
    const pFolder = projectRepository.create({ name: 'Com Thumb Pasta', projectType: 'music', projectFolderPath: dirFolder })

    const readiness = readProjectsPublicationReadiness(new Set([pLib.id, pFolder.id]))
    expect(readiness[pLib.id]).toEqual({ hasTitle: true, hasThumbnail: true })
    expect(readiness[pFolder.id]).toEqual({ hasTitle: false, hasThumbnail: true })
  })

  it('reconhece vídeo agendado com ou sem thumbnail e ignora projetos Flow', () => {
    const channel = channelRepository.create({
      name: 'Stonehound Test',
      description: '',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#ff5a36',
      channelType: 'music',
      active: true,
      folderPath: null,
    })
    const pNoThumb = projectRepository.create({ name: 'Agendado Sem Thumb', projectType: 'music', channelId: channel.id })
    channelRepository.createVideo({
      channelId: channel.id,
      title: 'Título Agendado',
      scheduledDate: '2026-12-31',
      status: 'agendando',
      projectId: pNoThumb.id,
      thumbnailPath: '',
    })

    const dirPub = makeDir('agendado-com-thumb')
    const thumbPath = makeImage(dirPub, 'pub-thumb.jpg')
    const pWithThumb = projectRepository.create({ name: 'Agendado Com Thumb', projectType: 'music', channelId: channel.id })
    channelRepository.createVideo({
      channelId: channel.id,
      title: 'Título Completo',
      scheduledDate: '2027-01-02',
      status: 'agendando',
      projectId: pWithThumb.id,
      thumbnailPath: thumbPath,
    })

    const pFlow = projectRepository.create({ name: 'Flow interno', projectType: 'music', workspace: 'flow' })

    const readiness = readProjectsPublicationReadiness(new Set())
    expect(readiness[pNoThumb.id]).toEqual({ hasTitle: true, hasThumbnail: false })
    expect(readiness[pWithThumb.id]).toEqual({ hasTitle: true, hasThumbnail: true })
    expect(readiness[pFlow.id]).toBeUndefined()
  })
})
