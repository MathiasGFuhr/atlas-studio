import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { unsafeProjectFolderReason } from './projectFolderSafety'

const home = path.resolve('/home/pessoa')

describe('apagar os arquivos de um projeto', () => {
  it.each([path.parse(home).root, home, path.join(home, 'Downloads'), path.join(home, 'Documents'), path.join(home, 'Desktop'), path.dirname(home)])('recusa a pasta genérica %s', (folder) => {
    expect(unsafeProjectFolderReason(folder, { home, sharedWith: null })).toContain('pasta geral')
  })

  it('recusa pasta usada por outro projeto', () => {
    expect(unsafeProjectFolderReason(path.join(home, 'Music', 'Show'), { home, sharedWith: 'Show 2' })).toContain('Show 2')
  })

  it('aceita a pasta própria do projeto', () => {
    expect(unsafeProjectFolderReason(path.join(home, 'Downloads', 'Show'), { home, sharedWith: null })).toBeNull()
  })
})
