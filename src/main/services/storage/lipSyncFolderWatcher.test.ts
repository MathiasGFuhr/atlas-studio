import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LipSyncSceneImagesSnapshot } from '../../../shared/lipSyncRefs'
import {
  LipSyncSceneImageWatcher,
  scanFolderReadyImageSceneNumbers,
} from './lipSyncFolderWatcher'

const tempDirs: string[] = []
const watchers: LipSyncSceneImageWatcher[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-lipsync-watch-'))
  tempDirs.push(dir)
  return dir
}

async function waitFor(predicate: () => boolean, timeoutMs = 2500): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timeout aguardando condição após ${timeoutMs}ms`)
    }
    await new Promise((r) => setTimeout(r, 25))
  }
}

afterEach(() => {
  while (watchers.length > 0) {
    watchers.pop()?.stop()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* melhor esforço */
    }
  }
})

describe('LipSyncSceneImageWatcher — atualização instantânea da aba Prompts Flow', () => {
  it('detecta imagens numeradas não vazias na pasta e ignora arquivos de 0 bytes ou sem número', () => {
    const dir = makeTempDir()
    fs.writeFileSync(path.join(dir, '1.png'), Buffer.from([137, 80, 78, 71]))
    fs.writeFileSync(path.join(dir, '03.jpg'), Buffer.from([255, 216, 255]))
    fs.writeFileSync(path.join(dir, '2.png'), Buffer.alloc(0))
    fs.writeFileSync(path.join(dir, 'capa.png'), Buffer.from([1, 2, 3]))
    fs.writeFileSync(path.join(dir, '1.mp3'), Buffer.from([1, 2, 3]))

    const res = scanFolderReadyImageSceneNumbers(dir)
    expect(res.sceneNumbers).toEqual([1, 3])
    expect(res.hasEmptyCandidate).toBe(true)
  })

  it('emite evento instantaneamente ao salvar 1.png na pasta e volta a exibir se o arquivo for removido', async () => {
    const dir = makeTempDir()
    const emitted: LipSyncSceneImagesSnapshot[] = []
    const watcher = new LipSyncSceneImageWatcher({
      getProjectFolder: () => dir,
      listActiveScenes: () => [{ imagePath: '' }, { imagePath: '' }, { imagePath: '' }],
      emit: (payload) => emitted.push(payload),
      debounceMs: 40,
      emptyRetryMs: 80,
    })
    watchers.push(watcher)

    const initial = watcher.watchProject('proj-1')
    expect(initial.readySceneNumbers).toEqual([])
    expect(emitted).toHaveLength(0)

    // Usuário salva imagem 1 do prompt 1 diretamente na pasta do projeto
    fs.writeFileSync(path.join(dir, '1.png'), Buffer.from('fake-png-bytes'))
    await waitFor(() => emitted.some((e) => e.readySceneNumbers.includes(1)))
    expect(emitted[emitted.length - 1]!.folderSceneNumbers).toEqual([1])
    expect(emitted[emitted.length - 1]!.readySceneNumbers).toEqual([1])

    // Chrome renomeia arquivo temporário para 2.jpg (download finalizado)
    const tmpFile = path.join(dir, 'download.crdownload')
    fs.writeFileSync(tmpFile, Buffer.from('fake-jpg-bytes'))
    fs.renameSync(tmpFile, path.join(dir, '2.jpg'))
    await waitFor(() => emitted.some((e) => e.readySceneNumbers.join(',') === '1,2'))

    // Se usuário excluir 1.png para regerar, o prompt 1 volta imediatamente
    fs.unlinkSync(path.join(dir, '1.png'))
    await waitFor(() => emitted[emitted.length - 1]!.readySceneNumbers.join(',') === '2')
  })

  it('emite atualização imediata via notifyProjectChanged quando imagem chega direto no banco lipsync_refs', () => {
    const dir = makeTempDir()
    const scenes: Array<{ imagePath: string }> = [{ imagePath: '' }, { imagePath: '' }]
    const emitted: LipSyncSceneImagesSnapshot[] = []
    const watcher = new LipSyncSceneImageWatcher({
      getProjectFolder: () => dir,
      listActiveScenes: () => scenes.map((s) => ({ ...s })),
      emit: (payload) => emitted.push(payload),
    })
    watchers.push(watcher)

    const initial = watcher.watchProject('proj-2')
    expect(initial.readySceneNumbers).toEqual([])

    scenes[0] = { imagePath: 'C:/userData/lipsync-refs/1.png' }
    watcher.notifyProjectChanged('proj-2')

    expect(emitted).toHaveLength(1)
    expect(emitted[0]!.readySceneNumbers).toEqual([1])
  })
})
