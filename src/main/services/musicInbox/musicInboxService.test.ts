import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getDb, initDatabase } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { musicInboxRepository } from '../../repositories/musicInboxRepository'
import { pendingInboxProjectIds } from '../../../shared/musicInbox'
import { createMusicInbox, type MusicInboxDeps } from './musicInboxService'

let root: string
let singer: string
let channelId: string
let exported: Set<string>
let broken: Set<string>

function deps(overrides: Partial<MusicInboxDeps> = {}): MusicInboxDeps {
  return {
    importTrack: async (filePath) => {
      if (broken.has(path.basename(filePath))) throw new Error('arquivo incompleto')
      return { id: `track-${path.basename(filePath)}`, duration: 120 }
    },
    isExported: (projectId) => exported.has(projectId),
    removeProject: (projectId) => { projectRepository.remove(projectId) },
    now: () => Date.now() + 60_000,
    ...overrides,
  }
}

function drop(relative: string, content = 'audio'): string {
  const file = path.join(singer, 'A fazer', relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
  return file
}

beforeAll(async () => {
  await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!)
})

beforeEach(() => {
  getDb().exec('DELETE FROM music_inbox; DELETE FROM projects; DELETE FROM channels;')
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-inbox-'))
  singer = path.join(root, 'Daniel')
  fs.mkdirSync(singer)
  channelId = channelRepository.create({ name: 'Daniel', active: true, folderPath: singer } as never).id
  exported = new Set()
  broken = new Set()
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('pasta "A fazer" do cantor', () => {
  it('cria as pastas e ignora o que já estava na pasta do cantor', async () => {
    fs.writeFileSync(path.join(singer, 'Antiga.mp3'), 'x')
    const inbox = createMusicInbox(deps())
    await inbox.scan()
    expect(fs.existsSync(path.join(singer, 'A fazer'))).toBe(true)
    expect(fs.existsSync(path.join(singer, 'Prontos'))).toBe(true)
    expect(inbox.snapshot().items).toEqual([])
    expect(projectRepository.list()).toEqual([])
  })

  it('cria um projeto pendente para cada música nova, inclusive em subpasta, uma única vez', async () => {
    drop('Graça.mp3')
    drop(path.join('Fonte Viva', 'Fonte Viva.wav'))
    drop('capa.png')
    const inbox = createMusicInbox(deps())
    await inbox.scan()
    await inbox.scan()
    const { items } = inbox.snapshot()
    expect(items.map((i) => i.name).sort()).toEqual(['Fonte Viva', 'Graça'])
    expect(items.every((i) => i.status === 'todo' && i.channelName === 'Daniel' && !i.fileMissing)).toBe(true)
    expect(projectRepository.list()).toHaveLength(2)
    expect(projectRepository.list().every((p) => p.channelId === channelId)).toBe(true)
    expect(pendingInboxProjectIds(items).size).toBe(2)
  })

  it('leituras simultâneas não duplicam o projeto', async () => {
    drop('Graça.mp3')
    const inbox = createMusicInbox(deps())
    await Promise.all([inbox.scan(), inbox.scan()])
    expect(projectRepository.list()).toHaveLength(1)
  })

  it('espera o download terminar antes de importar', async () => {
    drop('Graça.mp3')
    const inbox = createMusicInbox(deps({ now: () => Date.now() }))
    await inbox.scan()
    expect(inbox.snapshot().items).toEqual([])
  })

  it('arquivo que falha não deixa projeto vazio e é tentado de novo', async () => {
    drop('Graça.mp3')
    broken.add('Graça.mp3')
    const inbox = createMusicInbox(deps())
    await inbox.scan()
    expect(projectRepository.list()).toEqual([])
    expect(inbox.snapshot().errors.join()).toContain('Graça.mp3')
    broken.clear()
    drop('Graça.mp3', 'baixado de novo, inteiro')
    await inbox.scan()
    expect(inbox.snapshot().items).toHaveLength(1)
    expect(inbox.snapshot().errors).toEqual([])
  })

  it('arquivo corrompido não é reprocessado enquanto não mudar', async () => {
    drop('Ruim.mp3')
    let attempts = 0
    const inbox = createMusicInbox(deps({ importTrack: async () => { attempts += 1; throw new Error('corrompido') } }))
    await inbox.scan()
    await inbox.scan()
    expect(attempts).toBe(1)
    expect(inbox.snapshot().errors.join()).toContain('Ruim.mp3')
  })

  it('pronto: sai de "A fazer", vai para "Prontos" sem sobrescrever e sobe para Projetos', async () => {
    drop(path.join('Fonte Viva', 'Fonte Viva.mp3'), 'novo')
    fs.mkdirSync(path.join(singer, 'Prontos', 'Fonte Viva'), { recursive: true })
    fs.writeFileSync(path.join(singer, 'Prontos', 'Fonte Viva', 'Fonte Viva.mp3'), 'antigo')
    const inbox = createMusicInbox(deps())
    await inbox.scan()
    const [item] = inbox.snapshot().items
    inbox.markDone(item.id)
    const [done] = inbox.snapshot().items
    expect(done.status).toBe('done')
    expect(done.filePath).toBe(path.join(singer, 'Prontos', 'Fonte Viva', 'Fonte Viva (2).mp3'))
    expect(fs.readFileSync(done.filePath, 'utf8')).toBe('novo')
    expect(fs.existsSync(path.join(singer, 'A fazer', 'Fonte Viva'))).toBe(false)
    expect(fs.existsSync(path.join(singer, 'A fazer'))).toBe(true)
    expect(pendingInboxProjectIds(inbox.snapshot().items).size).toBe(0)
  })

  it('vídeo final exportado marca como pronto sozinho', async () => {
    drop('Graça.mp3')
    const inbox = createMusicInbox(deps())
    await inbox.scan()
    exported.add(inbox.snapshot().items[0].projectId)
    const result = await inbox.scan()
    expect(result.changed).toBe(true)
    expect(inbox.snapshot().items[0].status).toBe('done')
    expect(fs.existsSync(path.join(singer, 'Prontos', 'Graça.mp3'))).toBe(true)
  })

  it('mesma música baixada de novo depois de pronta vira um novo projeto', async () => {
    drop('Graça.mp3')
    const inbox = createMusicInbox(deps())
    await inbox.scan()
    inbox.markDone(inbox.snapshot().items[0].id)
    drop('Graça.mp3', 'outra versão')
    await inbox.scan()
    expect(inbox.snapshot().items.map((i) => i.status).sort()).toEqual(['done', 'todo'])
  })

  it('tirar da lista apaga o projeto, mantém o arquivo e não importa de novo', async () => {
    const file = drop('Graça.mp3')
    const inbox = createMusicInbox(deps())
    await inbox.scan()
    await inbox.dismiss(inbox.snapshot().items[0].id)
    await inbox.scan()
    expect(inbox.snapshot().items).toEqual([])
    expect(projectRepository.list()).toEqual([])
    expect(fs.existsSync(file)).toBe(true)
  })

  it('projeto excluído em outra tela some da lista sem voltar', async () => {
    drop('Graça.mp3')
    const inbox = createMusicInbox(deps())
    await inbox.scan()
    projectRepository.remove(inbox.snapshot().items[0].projectId)
    await inbox.scan()
    expect(inbox.snapshot().items).toEqual([])
    expect(projectRepository.list()).toEqual([])
    expect(musicInboxRepository.list()).toHaveLength(1)
  })

  it('cantor sem pasta aparece sem caminho e não quebra a leitura', async () => {
    channelRepository.create({ name: 'Maggie', active: true, folderPath: path.join(root, 'nao-existe') } as never)
    const inbox = createMusicInbox(deps())
    await inbox.scan()
    const folders = inbox.snapshot().folders
    expect(folders.find((f) => f.channelName === 'Maggie')?.inboxPath).toBeNull()
    expect(folders.find((f) => f.channelName === 'Daniel')?.inboxPath).toBe(path.join(singer, 'A fazer'))
  })

  it('não cria pasta para cantor inativo', async () => {
    const other = path.join(root, 'Parado')
    fs.mkdirSync(other)
    channelRepository.create({ name: 'Parado', active: false, folderPath: other } as never)
    await createMusicInbox(deps()).scan()
    expect(fs.existsSync(path.join(other, 'A fazer'))).toBe(false)
  })
})
