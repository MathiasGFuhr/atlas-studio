import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ManualFlowFolderWatcher, isRelevantManualFlowChange, type FolderWatchFn } from './ManualFlowFolderWatcher'

describe('vigia da pasta 00_Flow', () => {
  let dir = ''
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
    dir = ''
  })

  it('só reage a imagens e vídeos do usuário', () => {
    expect(isRelevantManualFlowChange('Cenas\\01 - V01 lipsync\\imagem.png')).toBe(true)
    expect(isRelevantManualFlowChange('Cenas/02 - B01 broll/video.mp4')).toBe(true)
    expect(isRelevantManualFlowChange('Referencias\\R01 - Banda\\Flow_abc.JPG')).toBe(true)
    expect(isRelevantManualFlowChange(null)).toBe(true)
    // Cópias de ingredientes que o próprio kit grava, textos do kit e downloads incompletos ficam de fora.
    expect(isRelevantManualFlowChange('Cenas\\01 - V01 lipsync\\referencias\\1 - cantor.png')).toBe(false)
    expect(isRelevantManualFlowChange('Cenas\\01 - V01 lipsync\\prompt_imagem.txt')).toBe(false)
    expect(isRelevantManualFlowChange('Cenas\\01 - V01 lipsync\\imagem.png.crdownload')).toBe(false)
    expect(isRelevantManualFlowChange('Cenas\\01 - V01 lipsync\\audio_01.wav')).toBe(false)
    expect(isRelevantManualFlowChange('Lipsync\\03.png')).toBe(true)
    expect(isRelevantManualFlowChange('Lipsync\\_ingredientes\\cantor - Cantor oficial.png')).toBe(false)
  })

  it('importa o que já existe ao começar, agrupa mudanças seguidas e para quando pedido', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-watch-'))
    let emit: (rel: string | null) => void = () => undefined
    let closed = false
    const watchFn: FolderWatchFn = (_dir, onChange) => {
      emit = onChange
      return { close: () => (closed = true) }
    }
    const calls: string[] = []
    const watcher = new ManualFlowFolderWatcher(
      async (runId) => {
        calls.push(runId)
      },
      { debounceMs: 20, stableCheckMs: 5, watchFn },
    )
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

    watcher.ensure('run-1', 'owner', dir)
    watcher.ensure('run-1', 'owner', dir) // mesma pasta: não recria a vigia
    await wait(80)
    expect(calls).toEqual(['run-1'])

    emit('Cenas\\01 - V01 lipsync\\imagem.png')
    emit('Cenas\\02 - B01 broll\\imagem.png')
    emit('Cenas\\01 - V01 lipsync\\prompt_imagem.txt')
    await wait(80)
    expect(calls).toEqual(['run-1', 'run-1'])

    emit('Cenas\\01 - V01 lipsync\\referencias\\1 - cantor.png')
    await wait(60)
    expect(calls).toHaveLength(2)

    watcher.stop('run-1')
    expect(closed).toBe(true)
    expect(watcher.isWatching('run-1')).toBe(false)
  })

  it('não vigia pasta que não existe', () => {
    const watcher = new ManualFlowFolderWatcher(async () => undefined, {
      watchFn: () => {
        throw new Error('não deveria vigiar')
      },
    })
    watcher.ensure('run-x', 'owner', path.join(os.tmpdir(), 'atlas-nao-existe-00-flow'))
    expect(watcher.isWatching('run-x')).toBe(false)
  })
})
