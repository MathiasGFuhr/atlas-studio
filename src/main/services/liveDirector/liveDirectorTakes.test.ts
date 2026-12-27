import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { activeSceneTake, listSceneTakeFiles, placeNewSceneTake } from './liveDirectorTakes'

describe('takes de uma cena no disco', () => {
  let dir = ''
  const write = (name: string, seconds: number, body = 'video') => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, body)
    fs.utimesSync(file, seconds, seconds)
    return file
  }
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takes ação ')) })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('lista só os arquivos da cena, do mais antigo ao mais novo', () => {
    write('4 1.mp4', 200)
    write('4.mp4', 100)
    write('4 2.mp4', 300)
    write('14.mp4', 100)
    write('4 3.mp4.part', 400)
    write('4 4.mp4', 500, '')
    expect(listSceneTakeFiles(dir, 4).map((take) => path.basename(take.path))).toEqual(['4.mp4', '4 1.mp4', '4 2.mp4'])
  })

  it('usa o take escolhido e, sem escolha, o mais novo', () => {
    const first = write('4.mp4', 100)
    const second = write('4 1.mp4', 200)
    const takes = listSceneTakeFiles(dir, 4)
    expect(activeSceneTake(takes, first)).toBe(first)
    expect(activeSceneTake(takes, null)).toBe(second)
    expect(activeSceneTake(takes, path.join(dir, 'apagado.mp4'))).toBe(second)
    expect(activeSceneTake([], first)).toBeNull()
  })
})

describe('take novo chegando na timeline', () => {
  const timeline = (assetId: string) => ({ aspect: '16:9', fps: 30, watermarks: [], clips: [{ id: 'c', assetId, trackId: 'v', start: 4, inPoint: 0, outPoint: 5, effects: [] }], tracks: [{ id: 'v', kind: 'video', name: 'Cantor', muted: true, locked: false, hidden: false }] }) as never
  const assets = [{ id: 'a1', sourcePath: '/show/lipsync/4.mp4' }, { id: 'a2', sourcePath: '/show/lipsync/4 1.mp4' }]
  const takes = [{ path: '/show/lipsync/4.mp4' }, { path: '/show/lipsync/4 1.mp4' }]

  it('substitui o take anterior no mesmo lugar quando ninguém escolheu', () => {
    const result = placeNewSceneTake(timeline('a1'), { assets, takes, newAssetId: 'a2', newPath: takes[1]!.path, chosenPath: null })!
    expect(result.timeline.clips.map((c) => [c.id, c.assetId, c.start])).toEqual([['c', 'a2', 4]])
    expect(result.clipId).toBe('c')
  })

  it('só guarda na biblioteca quando a pessoa já escolheu outro take', () => {
    const result = placeNewSceneTake(timeline('a1'), { assets, takes, newAssetId: 'a2', newPath: takes[1]!.path, chosenPath: takes[0]!.path })!
    expect(result.timeline.clips[0]!.assetId).toBe('a1')
  })

  it('não decide nada quando a cena ainda não está na timeline', () => {
    expect(placeNewSceneTake(timeline('outro'), { assets, takes, newAssetId: 'a2', newPath: takes[1]!.path, chosenPath: null })).toBeNull()
  })
})
