import path from 'node:path'
import { expect, it } from 'vitest'
import { resolveAudioRuntimeHome } from './pythonDiscovery'

/** Com o runtime real instalado, a suíte rodava o Demucs de verdade na CPU e estourava o tempo dos testes. */
it('a suíte nunca usa o runtime de áudio instalado no computador', () => {
  const isolatedRoot = path.dirname(process.env.ATLAS_USER_DATA_DIR!)
  expect(resolveAudioRuntimeHome()).toBe(path.join(isolatedRoot, 'audio-runtime'))
})
