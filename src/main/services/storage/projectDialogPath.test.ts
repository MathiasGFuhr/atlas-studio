import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { firstExistingDialogDirectory, resolveProjectDialogPath } from './projectDialogPath'
import { projectRepository } from '../../repositories/projectRepository'
import { channelRepository } from '../../repositories/channelRepository'

vi.mock('../../repositories/projectRepository', () => ({ projectRepository: { get: vi.fn() } }))
vi.mock('../../repositories/channelRepository', () => ({ channelRepository: { get: vi.fn() } }))
vi.mock('./projectFolders', () => ({ resolveEnvironmentRoot: vi.fn(), resolveProjectsRoot: vi.fn() }))

describe('pasta inicial dos diálogos de mídia por projeto', () => {
  let root: string
  let first: string
  let second: string
  let fallback: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-project-dialog-'))
    first = path.join(root, 'Faithful God')
    second = path.join(root, 'Born Is The King')
    fallback = path.join(root, 'Canal')
    for (const dir of [first, second, fallback]) fs.mkdirSync(dir)
  })

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  it('abre a pasta certa mesmo alternando entre projetos, sem memorizar o último diálogo', () => {
    const lookup = vi.fn((id: string) => ({ folderPath: id === 'a' ? first : second }))
    expect(resolveProjectDialogPath({ projectId: 'a' }, lookup)).toBe(first)
    expect(resolveProjectDialogPath({ projectId: 'b' }, lookup)).toBe(second)
    expect(resolveProjectDialogPath({ projectId: 'a', defaultPath: second }, lookup)).toBe(first)
    expect(lookup.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'a'])
  })

  it('usa o vínculo atual se o usuário mudar a pasta do projeto', () => {
    let linked = first
    const lookup = () => ({ folderPath: linked })
    expect(resolveProjectDialogPath({ projectId: 'a' }, lookup)).toBe(first)
    linked = second
    expect(resolveProjectDialogPath({ projectId: 'a' }, lookup)).toBe(second)
  })

  it('ignora pasta ausente e arquivo no lugar de pasta, preferindo fallback válido', () => {
    const file = path.join(root, 'imagem.png')
    fs.writeFileSync(file, 'imagem')
    fs.rmdirSync(first)
    const lookup = () => ({ folderPath: first, fallbackPaths: [file, fallback] })
    expect(resolveProjectDialogPath({ projectId: 'a' }, lookup)).toBe(fallback)
    expect(firstExistingDialogDirectory([file, first, second])).toBe(second)
  })

  it('aceita a pasta explícita nos importadores sem projeto e não usa outro projeto', () => {
    const lookup = vi.fn(() => ({ folderPath: first }))
    expect(resolveProjectDialogPath({ defaultPath: second }, lookup)).toBe(second)
    expect(resolveProjectDialogPath(undefined, lookup)).toBeUndefined()
    expect(resolveProjectDialogPath({ defaultPath: 'relativa' }, lookup)).toBeUndefined()
    expect(lookup).not.toHaveBeenCalled()
  })

  it('consulta o vínculo real por ID e usa a pasta do canal quando necessário', () => {
    vi.mocked(projectRepository.get).mockReturnValue({
      id: 'a', projectFolderPath: first, channelId: 'cantor', projectType: 'music',
    } as NonNullable<ReturnType<typeof projectRepository.get>>)
    vi.mocked(channelRepository.get).mockReturnValue({
      id: 'cantor', folderPath: fallback,
    } as NonNullable<ReturnType<typeof channelRepository.get>>)
    expect(resolveProjectDialogPath({ projectId: 'a' })).toBe(first)
    fs.rmdirSync(first)
    expect(resolveProjectDialogPath({ projectId: 'a' })).toBe(fallback)
    expect(projectRepository.get).toHaveBeenLastCalledWith('a')
  })

  it('não reutiliza a pasta se o projeto foi apagado ou se o disco foi desconectado', () => {
    expect(resolveProjectDialogPath({ projectId: 'apagado' }, () => null)).toBeUndefined()
    fs.rmdirSync(second)
    expect(resolveProjectDialogPath({ projectId: 'b' }, () => ({ folderPath: second }))).toBeUndefined()
  })
})
