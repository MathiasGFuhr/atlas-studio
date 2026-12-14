import { describe, expect, it } from 'vitest'
import {
  clearDismissedInstrumentalScene,
  markInstrumentalScenesDismissed,
  readDismissedInstrumentalScenes,
  readSavedInstrumentalChoices,
  writeSavedInstrumentalChoice,
  writeSavedInstrumentalChoices,
  type StorageLike,
} from './instrumentalChoices'

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
  }
}

describe('instrumentalChoices storage', () => {
  it('salva e restaura marcações por projeto e por pasta', () => {
    const storage = createMemoryStorage()
    writeSavedInstrumentalChoice(
      { projectId: 'proj-1', folderPath: 'D:\\Musicas\\Minha Música\\' },
      1,
      { presetIds: ['violao', 'guitarra'], custom: '' },
      storage,
    )
    writeSavedInstrumentalChoice(
      { projectId: 'proj-1', folderPath: 'D:\\Musicas\\Minha Música\\' },
      2,
      { presetIds: ['banda'], custom: 'sanfona' },
      storage,
    )

    expect(
      readSavedInstrumentalChoices(
        { projectId: 'proj-1', numbers: [1, 2, 3] },
        storage,
      ),
    ).toEqual({
      1: { presetIds: ['violao', 'guitarra'], custom: '' },
      2: { presetIds: ['banda'], custom: 'sanfona' },
    })

    // Mesma pasta com barra/caixa diferentes também recupera as marcações.
    expect(
      readSavedInstrumentalChoices(
        { folderPath: 'd:/musicas/minha música', numbers: [1, 2] },
        storage,
      ),
    ).toEqual({
      1: { presetIds: ['violao', 'guitarra'], custom: '' },
      2: { presetIds: ['banda'], custom: 'sanfona' },
    })
  })

  it('remove a marcação quando a escolha fica vazia', () => {
    const storage = createMemoryStorage()
    writeSavedInstrumentalChoices(
      { projectId: 'proj-1', folderPath: 'C:/Musicas/A' },
      {
        1: { presetIds: ['piano'], custom: '' },
        2: { presetIds: ['baixo'], custom: '' },
      },
      storage,
    )
    writeSavedInstrumentalChoice(
      { projectId: 'proj-1', folderPath: 'C:/Musicas/A' },
      1,
      { presetIds: [], custom: '' },
      storage,
    )

    expect(readSavedInstrumentalChoices({ projectId: 'proj-1' }, storage)).toEqual({
      2: { presetIds: ['baixo'], custom: '' },
    })
  })

  it('persiste cenas dispensadas por projeto/pasta e limpa ao salvar escolha explícita', () => {
    const storage = createMemoryStorage()
    markInstrumentalScenesDismissed(
      { projectId: 'proj-1', folderPath: 'D:\\Musicas\\Born Is The King\\' },
      { numbers: [14, 18], itemIds: ['ref-14', 'ref-18'] },
      storage,
    )

    const byProject = readDismissedInstrumentalScenes({ projectId: 'proj-1' }, storage)
    expect([...byProject.numbers]).toEqual([14, 18])
    expect([...byProject.itemIds]).toEqual(['ref-14', 'ref-18'])

    const byFolder = readDismissedInstrumentalScenes(
      { folderPath: 'd:/musicas/born is the king' },
      storage,
    )
    expect([...byFolder.numbers]).toEqual([14, 18])
    expect([...byFolder.itemIds]).toEqual(['ref-14', 'ref-18'])

    // Ao responder a cena 14 explicitamente, ela sai das dispensadas enquanto a 18 segue dispensada.
    writeSavedInstrumentalChoice(
      { projectId: 'proj-1', folderPath: 'D:\\Musicas\\Born Is The King\\' },
      14,
      { presetIds: ['guitarra'], custom: '' },
      storage,
    )
    clearDismissedInstrumentalScene(
      { projectId: 'proj-1', folderPath: 'D:\\Musicas\\Born Is The King\\' },
      { number: 14, itemId: 'ref-14' },
      storage,
    )

    const after = readDismissedInstrumentalScenes({ projectId: 'proj-1' }, storage)
    expect([...after.numbers]).toEqual([18])
    expect([...after.itemIds]).toEqual(['ref-18'])
    expect(readSavedInstrumentalChoices({ projectId: 'proj-1' }, storage)).toEqual({
      14: { presetIds: ['guitarra'], custom: '' },
    })
  })
})
