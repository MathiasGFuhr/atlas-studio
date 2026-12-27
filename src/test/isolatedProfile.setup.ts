import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Isolamento obrigatório da suíte Vitest.
 * Fora do Electron, `getUserDataPath()` recai em `%APPDATA%\Atlas Studio` (perfil de PRODUÇÃO).
 * Cada worker de teste recebe um userData/workspace temporário próprio, para que nenhum teste
 * leia ou grave no banco, caches ou mídias reais.
 */
const isolatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), `atlas-vitest-${process.pid}-`))
const userDataDir = path.join(isolatedRoot, 'user-data')
const workspaceDir = path.join(isolatedRoot, 'workspace')
fs.mkdirSync(userDataDir, { recursive: true })
fs.mkdirSync(workspaceDir, { recursive: true })

process.env.ATLAS_USER_DATA_DIR = userDataDir
process.env.ATLAS_WORKSPACE_ROOT = workspaceDir
// Pasta vazia: com o Demucs instalado no computador, os testes separavam áudio de verdade e estouravam o tempo.
process.env.ATLAS_AUDIO_RUNTIME_HOME = path.join(isolatedRoot, 'audio-runtime')
process.env.ATLAS_TEST_ISOLATED_PROFILE = '1'
