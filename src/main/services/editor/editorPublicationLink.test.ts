import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { getDb, initDatabase } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { productionCenterRepository } from '../../repositories/productionCenterRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { ensurePublicationProjectForEditor } from './editorPublicationLink'

beforeAll(async () => {
  await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!)
})

function makeChannel(name: string) {
  return channelRepository.create({
    name,
    description: '',
    avatarPath: '',
    nicheId: null,
    youtubeUrl: '',
    color: '#ff5a36',
    channelType: 'music',
    active: true,
    folderPath: null,
  })
}

describe('ensurePublicationProjectForEditor', () => {
  it('reaproveita o projeto musical já vinculado sem criar duplicata', () => {
    const channel = makeChannel('Maggie Link')
    const music = projectRepository.create({
      name: 'Reason for My Song',
      projectType: 'music',
      channelId: channel.id,
      workspace: 'music',
    })
    const editor = editorRepository.createProject({
      name: 'Reason for My Song',
      aspect: '16:9',
      channelId: channel.id,
      musicProjectId: music.id,
    })

    const result = ensurePublicationProjectForEditor(editor.id)
    expect(result.createdMusicProject).toBe(false)
    expect(result.musicProject.id).toBe(music.id)
    expect(result.editorProject.musicProjectId).toBe(music.id)
  })

  it('cria e vincula um projeto musical para montagem avulsa sem duplicar o projeto do Editor', () => {
    const channel = makeChannel('Daniel Avulso')
    const beforeEditors = editorRepository.listProjects().length
    const editor = editorRepository.createProject({
      name: 'Nova Montagem Direta',
      aspect: '16:9',
      channelId: channel.id,
    })
    expect(editor.musicProjectId).toBeNull()

    const first = ensurePublicationProjectForEditor(editor.id)
    expect(first.createdMusicProject).toBe(true)
    expect(first.musicProject.channelId).toBe(channel.id)
    expect(first.editorProject.musicProjectId).toBe(first.musicProject.id)
    expect(productionCenterRepository.snapshot(first.musicProject.id).data.editorProjectId).toBe(
      editor.id,
    )
    // Garante que nenhum segundo projeto vazio no Editor foi criado.
    expect(editorRepository.listProjects().length).toBe(beforeEditors + 1)

    // Idempotente em chamadas repetidas.
    const second = ensurePublicationProjectForEditor(editor.id)
    expect(second.createdMusicProject).toBe(false)
    expect(second.musicProject.id).toBe(first.musicProject.id)
  })

  it('reaproveita projeto musical existente quando a pasta salva de entrega é a mesma e pertence ao mesmo cantor', () => {
    const channel = makeChannel('Cantora Pasta')
    const folder = fs.mkdtempSync(path.join(process.env.ATLAS_WORKSPACE_ROOT!, 'ed-pub-folder-'))
    const music = projectRepository.create({
      name: 'Música da Pasta',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: folder,
      workspace: 'music',
    })
    const editor = editorRepository.createProject({
      name: 'Montagem Legada',
      aspect: '16:9',
      channelId: channel.id,
    })
    getDb()
      .prepare('INSERT INTO app_settings(key, value) VALUES (?, ?)')
      .run(`editor_delivery_folder:v1:${editor.id}`, folder)

    const result = ensurePublicationProjectForEditor(editor.id)
    expect(result.createdMusicProject).toBe(false)
    expect(result.musicProject.id).toBe(music.id)
    expect(result.editorProject.musicProjectId).toBe(music.id)
  })

  it('exige cantor válido quando a montagem não tem canal vinculado', () => {
    const editor = editorRepository.createProject({
      name: 'Sem Cantor',
      aspect: '16:9',
    })
    expect(() => ensurePublicationProjectForEditor(editor.id)).toThrow(/Escolha um cantor/)

    const channel = makeChannel('Cantor Escolhido Depois')
    const result = ensurePublicationProjectForEditor(editor.id, channel.id)
    expect(result.createdMusicProject).toBe(true)
    expect(result.musicProject.channelId).toBe(channel.id)
    expect(result.editorProject.channelId).toBe(channel.id)
  })
})
