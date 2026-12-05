import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from './db/database'
import { createIsolatedTestDb } from './services/aiStudio/aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('./db/database', async () => {
  const actual = await vi.importActual<typeof import('./db/database')>('./db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
    getUserDataPath: () => tempRoot,
  }
})

import { settingsRepository } from './repositories/settingsRepository'
import { CreativeSandboxService } from './services/creativeRuntime/CreativeSandboxService'
import { sanitizeLogString } from './services/logging/logger'
import { buildFlowPilotDetachedLaunch } from './services/flow/video/FlowPilotServiceManager'
import { moveDownloadedFileToProjectRoot } from './services/flow/flowIngest'
import { readImageDataUrl } from './services/storage/profilePhoto'
import { CreativeCodeLabRunner } from './services/creativeEngine/CreativeCodeLabRunner'

describe('Wave A — Regressões de Segurança, Sandbox, Segredos e Persistência', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-wave-a-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  })

  it('ATLAS-QA-001: CreativeSandboxService bloqueia prototype/constructor escape em node:vm', () => {
    const sandbox = new CreativeSandboxService()

    const ok = sandbox.runSandboxedJsGenerator<{ doubled: number }>({
      code: 'return { doubled: (params.value || 0) * 2 };',
      params: { value: 21 },
    })
    expect(ok).toEqual({ ok: true, value: { doubled: 42 } })

    const escapeViaObject = sandbox.runSandboxedJsGenerator({
      code: 'const F = Object["const" + "ructor"]; return F("return process.env")();',
      params: {},
    })
    expect(escapeViaObject.ok).toBe(false)

    const escapeViaParams = sandbox.runSandboxedJsGenerator({
      code: 'const c = "const" + "ructor"; return params[c][c]("return process.pid")();',
      params: { a: 1 },
    })
    expect(escapeViaParams.ok).toBe(false)

    const escapeViaFn = sandbox.runSandboxedJsGenerator({
      code: 'const c = "const" + "ructor"; return (() => {})[c]("return globalThis")();',
      params: {},
    })
    expect(escapeViaFn.ok).toBe(false)
  })

  it('ATLAS-QA-002: settingsRepository não vaza nem corrompe credenciais comfy/RunPod/HF/S3 em get() ou update()', () => {
    const db = activeDb!
    const upsert = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    upsert.run('comfyRunpodApiKey', 'rpa_raw_secret_1234567890abcdef')
    upsert.run('comfyRunpodApiKeyEnc', 'AQAA_ENC_BLOB_RAW')
    upsert.run('comfyHfToken', 'hf_secret_token_999')
    upsert.run('comfyHttpAuth', 'user:superpass')
    upsert.run('comfyRunpodS3CredsEnc', 'AQAA_S3_BLOB_RAW')
    upsert.run('comfyConfig', JSON.stringify({ baseUrl: 'https://pod-8188.proxy.runpod.net' }))

    const readSettings = settingsRepository.get() as unknown as Record<string, unknown>
    expect(readSettings.comfyRunpodApiKey).toBeUndefined()
    expect(readSettings.comfyRunpodApiKeyEnc).toBeUndefined()
    expect(readSettings.comfyHfToken).toBeUndefined()
    expect(readSettings.comfyHttpAuth).toBeUndefined()
    expect(readSettings.comfyRunpodS3CredsEnc).toBeUndefined()
    expect(readSettings.comfyConfig).toBeUndefined()

    // Atualizar um campo normal NÃO deve regravar nem envolver com aspas os valores crus do comfyStore
    settingsRepository.update({ accountName: 'Produtor Atlas' })

    const rawRunpod = db.prepare('SELECT value FROM settings WHERE key = ?').get('comfyRunpodApiKey') as {
      value: string
    }
    const rawEnc = db.prepare('SELECT value FROM settings WHERE key = ?').get('comfyRunpodApiKeyEnc') as {
      value: string
    }
    const rawComfyCfg = db.prepare('SELECT value FROM settings WHERE key = ?').get('comfyConfig') as {
      value: string
    }
    expect(rawRunpod.value).toBe('rpa_raw_secret_1234567890abcdef')
    expect(rawEnc.value).toBe('AQAA_ENC_BLOB_RAW')
    expect(rawComfyCfg.value).toBe(JSON.stringify({ baseUrl: 'https://pod-8188.proxy.runpod.net' }))
    expect(settingsRepository.get().accountName).toBe('Produtor Atlas')
  })

  it('ATLAS-QA-002: sanitizeLogString redige segredos mesmo em strings > 400 chars sem apagar mensagens humanas', () => {
    const padding = 'x'.repeat(420)
    const longLine = `${padding} ATLAS_BROKER_TOKEN="atk_superSecretBroker987654321" Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb`
    const sanitizedLong = sanitizeLogString(longLine)
    expect(sanitizedLong).not.toContain('atk_superSecretBroker987654321')
    expect(sanitizedLong).not.toContain('eyJhbGciOiJIUzI1NiJ9')

    const longPrefixSecret = `ATLAS_BROKER_TOKEN=atk_secret_early_1234567890 ${'y'.repeat(450)}`
    const sanitizedEarly = sanitizeLogString(longPrefixSecret)
    expect(sanitizedEarly).not.toContain('atk_secret_early_1234567890')
    expect(sanitizedEarly).toContain('[redacted]')

    const queryKey = sanitizeLogString('https://pixabay.com/api/videos/?key=MY_PIXABAY_SECRET_123&q=sunrise')
    expect(queryKey).not.toContain('MY_PIXABAY_SECRET_123')
    expect(queryKey).toContain('key=[redacted]')

    // Mensagens humanas de erro sem segredo não são apagadas
    const humanErr = sanitizeLogString('Token expirado na sessão; faça login novamente.')
    expect(humanErr).toContain('Token expirado')
  })

  it('ATLAS-QA-005: FlowPilotServiceManager bloqueia metacaracteres cmd.exe', () => {
    expect(() =>
      buildFlowPilotDetachedLaunch({
        nodeCommand: 'C:\\Program Files\\nodejs\\node.exe',
        entry: 'D:\\Projetos\\FlowPilot&calc.exe\\main.js',
        logPath: 'D:\\logs\\out.log',
      }),
    ).toThrow(/FLOWPILOT_LAUNCH_UNSAFE_PATH/)
  })

  it('ATLAS-QA-005: flowIngest bloqueia ingestão/exclusão fora de Downloads/tmp ou não-imagem', () => {
    const projectDir = path.join(tempRoot, 'proj')
    fs.mkdirSync(projectDir, { recursive: true })
    const nonImage = path.join(tempRoot, 'important.txt')
    fs.writeFileSync(nonImage, 'keep-me')

    expect(() =>
      moveDownloadedFileToProjectRoot({
        tempFilePath: nonImage,
        projectFolderPath: projectDir,
        sceneNumber: 1,
        mimeType: 'image/png',
      }),
    ).toThrow(/Ingestão 4K bloqueada/)
    expect(fs.existsSync(nonImage)).toBe(true)
  })

  it('ATLAS-QA-005: readImageDataUrl bloqueia caminhos UNC e CreativeCodeLabRunner sanitiza recipeId', () => {
    expect(readImageDataUrl('\\\\attacker-server\\share\\logo.png')).toBeNull()

    const runner = new CreativeCodeLabRunner()
    const libDir = path.join(tempRoot, 'lib')
    const saved = runner.saveReusableRecipe(
      {
        recipeId: '../../evil/escape',
        title: "Don't break drawtext",
        kind: 'title_card',
        durationSec: 2,
        width: 640,
        height: 360,
        fps: 15,
        artisticRationale: 'test',
        parameters: {},
        saveAsReusableResource: true,
        autoApplyToFutureProductions: false,
      } as never,
      libDir,
    )
    expect(path.resolve(saved).startsWith(path.resolve(libDir, 'reusable-effects'))).toBe(true)
  })
})
