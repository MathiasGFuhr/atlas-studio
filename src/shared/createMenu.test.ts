import { describe, expect, it } from 'vitest'
import { createMenuAreaFromPath, createMenuOrder } from './createMenu'

describe('createMenu', () => {
  it('detecta área musical pela rota', () => {
    expect(createMenuAreaFromPath('/musica')).toBe('music')
    expect(createMenuAreaFromPath('/musica/prompts')).toBe('music')
    expect(createMenuAreaFromPath('/')).toBe('home')
  })

  it('"Nova produção" (Clipe com IA) é sempre a primeira opção', () => {
    expect(createMenuOrder('home')[0]).toBe('production')
    expect(createMenuOrder('music')[0]).toBe('production')
  })

  it('prioriza projeto de música logo depois e não esconde opções', () => {
    expect(createMenuOrder('home')[1]).toBe('music')
    expect(createMenuOrder('music')[1]).toBe('music')
    expect([...createMenuOrder('home')].sort()).toEqual(['channel', 'music', 'production', 'task'])
    expect([...createMenuOrder('music')].sort()).toEqual(['channel', 'music', 'production', 'task'])
  })
})
