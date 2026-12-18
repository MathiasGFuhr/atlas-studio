import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
vi.mock('../comfyStore', () => ({ sqliteComfyStore: {} }))
import { scanLocalModels, compareModelInventory } from './ComfyModelSyncService'
describe('Comfy model sync inventory', () => {
  it('preserves subfolders, filters non-model secrets/scripts and never follows symlinks', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-models-'))
    try {
      await fs.mkdir(path.join(root, 'checkpoints'))
      await fs.mkdir(path.join(root, 'loras', 'nested'), { recursive: true })
      await fs.writeFile(path.join(root, 'checkpoints', 'model.safetensors'), 'model')
      await fs.writeFile(path.join(root, 'loras', 'nested', 'a.gguf'), 'gguf')
      await fs.writeFile(path.join(root, 'loras', 'nested', '.env'), 'secret')
      await fs.writeFile(path.join(root, 'checkpoints', 'script.py'), 'script')
      await fs.symlink(path.join(root, 'checkpoints', 'model.safetensors'), path.join(root, 'checkpoints', 'linked.safetensors'))
      const files = await scanLocalModels(root)
      expect(files.map(f => f.relativePath)).toEqual(['checkpoints/model.safetensors', 'loras/nested/a.gguf'])
      const prefix = 'ComfyUI/models/'
      const remote = compareModelInventory(files, [{ key: prefix + files[0]!.relativePath, sizeBytes: 5 }, { key: prefix + files[1]!.relativePath, sizeBytes: 9 }], prefix)
      expect(remote.map(f => f.status)).toEqual(['same_size', 'conflict'])
      expect(compareModelInventory(files, [], prefix).every(f => f.status === 'new')).toBe(true)
    } finally { await fs.rm(root, { recursive: true, force: true }) }
  })
})
