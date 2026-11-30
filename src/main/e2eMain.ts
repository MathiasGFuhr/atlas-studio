import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { bootAtlasApp } from './boot'
import { registerAtlasMediaScheme } from './services/media/atlasMediaProtocol'

/**
 * Entrypoint exclusivo de `npm run test:e2e`.
 * O fluxo antigo de geração de roteiro foi removido — o boot valida o app.
 * Sempre usa um perfil temporário isolado: o E2E nunca abre nem migra o banco de produção.
 */
if (!process.env.ATLAS_USER_DATA_DIR?.trim()) {
  process.env.ATLAS_USER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-e2e-'))
}
app.setPath('userData', path.resolve(process.env.ATLAS_USER_DATA_DIR))

registerAtlasMediaScheme()

if (app.isPackaged) {
  app.setName('Atlas Studio')
}

app.whenReady().then(async () => {
  try {
    await bootAtlasApp()
    console.log('[atlas-e2e]', JSON.stringify({ ok: true, mode: 'boot-only', userData: app.getPath('userData') }, null, 2))
    app.exit(0)
  } catch (error) {
    console.error('[atlas-e2e] failed', error)
    app.exit(1)
  }
})
