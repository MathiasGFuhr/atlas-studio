import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDb, initDatabase } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { musicInboxRepository } from '../../repositories/musicInboxRepository'
import { pendingInboxProjectIds } from '../../../shared/musicInbox'
import { movedPath } from '../storage/movedPaths'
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

  describe('a pasta do projeto vai inteira para "Prontos"', () => {
    /** Exportar cria a pasta do projeto dentro da pasta do cantor, com vídeo e cortes. */
    function produce(projectId: string, name: string): string {
      const folder = path.join(singer, name)
      for (const file of ['Exportação/clipe.mp4', 'Shorts/verso.mp4', 'cortes/plano.json']) {
        fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true })
        fs.writeFileSync(path.join(folder, file), file.endsWith('.json') ? JSON.stringify({ audio: path.join(folder, 'a.wav') }) : 'v')
      }
      projectRepository.update(projectId, { projectFolderPath: folder })
      return folder
    }
    async function song(file: string, overrides: Partial<MusicInboxDeps> = {}) {
      drop(file)
      const inbox = createMusicInbox(deps(overrides))
      await inbox.scan()
      return { inbox, item: inbox.snapshot().items[0] }
    }

    it('leva vídeo, Shorts, cortes e a música juntos, e atualiza os caminhos guardados', async () => {
      const { inbox, item } = await song(path.join('Fonte Viva', 'Fonte Viva.mp3'))
      drop(path.join('Fonte Viva', 'letra.txt'), 'letra')
      const old = produce(item.projectId, 'Fonte Viva')
      const saved = path.join(root, 'preview'), video = path.join(old, 'Exportação', 'clipe.mp4')
      fs.mkdirSync(saved)
      fs.writeFileSync(path.join(saved, 'plan.json'), JSON.stringify({ video, url: `atlas-media://local/?p=${encodeURIComponent(video)}`, other: `${old} 2` }))
      getDb().prepare('INSERT OR REPLACE INTO app_settings(key, value) VALUES (?, ?)').run('t:exact', old)
      getDb().prepare('INSERT OR REPLACE INTO app_settings(key, value) VALUES (?, ?)').run('t:json', JSON.stringify({ video, near: `${old} 2` }))
      const done = createMusicInbox(deps({ jsonRoots: () => [saved] }))
      done.markDone(item.id)

      const target = path.join(singer, 'Prontos', 'Fonte Viva'), moved = path.join(target, 'Exportação', 'clipe.mp4')
      expect(fs.existsSync(old)).toBe(false)
      expect(fs.readdirSync(target).sort()).toEqual(['Exportação', 'Fonte Viva.mp3', 'Shorts', 'cortes', 'letra.txt'])
      expect(fs.existsSync(path.join(singer, 'A fazer', 'Fonte Viva'))).toBe(false)
      expect(projectRepository.get(item.projectId)?.projectFolderPath).toBe(target)
      expect(inbox.snapshot().items[0]).toMatchObject({ status: 'done', filePath: path.join(target, 'Fonte Viva.mp3'), fileMissing: false })
      const setting = (key: string) => getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key)!.value as string
      expect(setting('t:exact')).toBe(target)
      expect(JSON.parse(setting('t:json'))).toEqual({ video: moved, near: `${old} 2` })
      expect(JSON.parse(fs.readFileSync(path.join(saved, 'plan.json'), 'utf8'))).toEqual({ video: moved, url: `atlas-media://local/?p=${encodeURIComponent(moved)}`, other: `${old} 2` })
      expect(JSON.parse(fs.readFileSync(path.join(target, 'cortes', 'plano.json'), 'utf8'))).toEqual({ audio: path.join(target, 'a.wav') })
      expect(movedPath(video)).toBe(moved)
    })

    it('junta o que já estava dividido: música em "Prontos" e o resto na pasta do cantor', async () => {
      const { inbox, item } = await song(path.join('Baixada', 'Good Mood.mp3'))
      inbox.markDone(item.id)
      expect(inbox.snapshot().items[0].filePath).toBe(path.join(singer, 'Prontos', 'Baixada', 'Good Mood.mp3'))
      const old = produce(item.projectId, 'Good Mood')
      const doneAt = inbox.snapshot().items[0].doneAt
      expect((await inbox.scan()).changed).toBe(true)
      expect(fs.existsSync(old)).toBe(false)
      expect(fs.readdirSync(path.join(singer, 'Prontos'))).toEqual(['Good Mood'])
      expect(inbox.snapshot().items[0]).toMatchObject({ filePath: path.join(singer, 'Prontos', 'Good Mood', 'Good Mood.mp3'), doneAt })
      expect((await inbox.scan()).changed).toBe(false)
    })

    it('não sobrescreve arquivos nem mistura com a pasta de outro projeto', async () => {
      const { inbox, item } = await song('Graça.mp3')
      const old = produce(item.projectId, 'Graça')
      const other = projectRepository.create({ name: 'Graça', projectType: 'music', channelId })
      const taken = path.join(singer, 'Prontos', 'Graça')
      fs.mkdirSync(taken); fs.writeFileSync(path.join(taken, 'dela.mp4'), 'x')
      projectRepository.update(other.id, { projectFolderPath: taken })
      inbox.markDone(item.id)
      expect(fs.existsSync(old)).toBe(false)
      expect(fs.readdirSync(taken)).toEqual(['dela.mp4'])
      expect(projectRepository.get(item.projectId)?.projectFolderPath).toBe(`${taken} (2)`)
      expect(fs.existsSync(path.join(`${taken} (2)`, 'Graça.mp3'))).toBe(true)
    })

    it('não mistura com a música pronta de outro projeto que está numa pasta de mesmo nome', async () => {
      const first = await song(path.join('Graça', 'Outra.mp3'))
      first.inbox.markDone(first.item.id)
      drop('Graça.mp3')
      await first.inbox.scan()
      const item = first.inbox.snapshot().items.find((i) => i.status === 'todo')!
      produce(item.projectId, 'Graça')
      first.inbox.markDone(item.id)
      expect(fs.readdirSync(path.join(singer, 'Prontos', 'Graça'))).toEqual(['Outra.mp3'])
      expect(fs.existsSync(path.join(singer, 'Prontos', 'Graça (2)', 'Graça.mp3'))).toBe(true)
    })

    it('com o projeto ocupado espera, e leva a pasta na próxima leitura', async () => {
      let busy = true
      const { inbox, item } = await song('Graça.mp3', { isFolderBusy: () => busy })
      const old = produce(item.projectId, 'Graça')
      inbox.markDone(item.id)
      await inbox.scan()
      expect(fs.existsSync(old)).toBe(true)
      expect(projectRepository.get(item.projectId)?.projectFolderPath).toBe(old)
      busy = false
      await inbox.scan()
      expect(fs.existsSync(old)).toBe(false)
      expect(fs.existsSync(path.join(singer, 'Prontos', 'Graça', 'Graça.mp3'))).toBe(true)
    })

    it('não mexe em projeto a fazer nem em pasta escolhida fora da pasta do cantor', async () => {
      const { inbox, item } = await song('Graça.mp3')
      const old = produce(item.projectId, 'Graça')
      await inbox.scan()
      expect(fs.existsSync(old)).toBe(true)
      const outside = path.join(root, 'Outro lugar')
      fs.renameSync(old, outside)
      projectRepository.update(item.projectId, { projectFolderPath: outside })
      inbox.markDone(item.id)
      expect(fs.existsSync(outside)).toBe(true)
      expect(fs.existsSync(path.join(singer, 'Prontos', 'Graça.mp3'))).toBe(true)
    })

    it('música tocando na hora da mudança: nada se divide e tudo se junta depois', async () => {
      for (const [file, name] of [[path.join('Fonte Viva', 'Fonte Viva.mp3'), 'Fonte Viva'], [path.join('Baixada', 'Graça.mp3'), 'Graça']] as const) {
        const { inbox, item } = await song(file)
        inbox.markDone(item.id)
        const audio = inbox.snapshot().items.find((i) => i.id === item.id)!.filePath
        fs.writeFileSync(path.join(path.dirname(audio), 'capa.png'), 'c')
        const old = produce(item.projectId, name)
        const real = fs.renameSync
        const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
          if (from === audio) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
          real(from, to)
        })
        await inbox.scan()
        expect(inbox.snapshot().errors.join()).toContain('em uso')
        expect(fs.existsSync(path.join(old, 'Exportação', 'clipe.mp4'))).toBe(true)
        expect(fs.existsSync(audio)).toBe(true)
        spy.mockRestore()
        await inbox.scan()
        const target = path.join(singer, 'Prontos', name)
        expect(fs.readdirSync(target).sort()).toEqual(['Exportação', `${name}.mp3`, 'Shorts', 'capa.png', 'cortes'].sort())
        expect(inbox.snapshot().items.find((i) => i.id === item.id)!.filePath).toBe(path.join(target, `${name}.mp3`))
        expect(fs.existsSync(old)).toBe(false)
      }
      expect(fs.readdirSync(path.join(singer, 'Prontos')).sort()).toEqual(['Fonte Viva', 'Graça'])
    })

    it('projeto novo com o mesmo nome usa a pasta dele, não a que já foi para "Prontos"', async () => {
      const { inbox, item } = await song('Graça.mp3')
      const video = path.join(produce(item.projectId, 'Graça'), 'Exportação', 'clipe.mp4')
      inbox.markDone(item.id)
      expect(movedPath(video)).toBe(path.join(singer, 'Prontos', 'Graça', 'Exportação', 'clipe.mp4'))
      fs.mkdirSync(path.dirname(video), { recursive: true }); fs.writeFileSync(video, 'novo')
      expect(movedPath(video)).toBe(video)
    })

    it('pasta em uso no Windows: avisa, não perde nada e tenta de novo', async () => {
      const { inbox, item } = await song('Graça.mp3')
      const old = produce(item.projectId, 'Graça')
      const real = fs.renameSync
      const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (from === old) throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
        real(from, to)
      })
      inbox.markDone(item.id)
      await inbox.scan()
      expect(inbox.snapshot().errors.join()).toContain('em uso')
      expect(projectRepository.get(item.projectId)?.projectFolderPath).toBe(old)
      spy.mockRestore()
      await inbox.scan()
      expect(inbox.snapshot().errors).toEqual([])
      expect(fs.existsSync(path.join(singer, 'Prontos', 'Graça', 'Exportação', 'clipe.mp4'))).toBe(true)
    })
  })
})
