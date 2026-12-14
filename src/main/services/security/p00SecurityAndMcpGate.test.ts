import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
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

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
  getDatabasePath: () => path.join(tempRoot, 'atlas-studio.db'),
}))

import type { StockMediaCandidate } from '../../../shared/creativeEngine/stockAndResearch'
import {
  validateSandboxPathAccess,
} from '../../../shared/creativeRuntime/sandboxAndDeps'
import { AtlasToolsExecutor } from '../aiStudio/AtlasToolsExecutor'
import {
  forwardRpcToCentralBroker,
  startAtlasCentralBroker,
  type RunningCentralBroker,
} from '../aiStudio/mcp/atlasCentralBroker'
import { AntigravityService } from '../antigravity/AntigravityService'
import { buildCleanClaudeCliEnv } from '../claude/ClaudeService'
import { buildCodexExecInvocation } from '../codex/transport'
import { StockFootageEngineService } from '../creativeEngine/StockFootageEngineService'
import { createCreativeRuntimeMcpExtension } from '../creativeRuntime/CreativeRuntimeMcpExtension'
import { CreativeRuntimeService } from '../creativeRuntime/CreativeRuntimeService'
import { CreativeSandboxService } from '../creativeRuntime/CreativeSandboxService'
import {
  MotionCompositionEngine,
  validateCompositionBounds,
} from '../creativeRuntime/MotionCompositionEngine'
import { NeuralMediaWorkerService } from '../creativeRuntime/NeuralMediaWorkerService'
import {
  buildEditorMcpSessionToolPolicy,
  cleanupStaleEditorMcpConfigFiles,
} from '../editor/editorMcpSession'
import {
  hasDangerousPathSyntax,
  isPrivateOrReservedIp,
  sanitizeMediaExtension,
  validateContainedPath,
  validateSafeExternalDownloadUrl,
} from './networkAndPathGuards'

function makeValidCandidate(overrides: Partial<StockMediaCandidate> = {}): StockMediaCandidate {
  return {
    id: 'cand-p00-1',
    origin: 'pexels',
    mediaKind: 'video',
    title: 'Golden horizon',
    url: 'https://www.pexels.com/video/golden-horizon-123/',
    previewUrl: 'https://images.pexels.com/videos/123/preview.jpg',
    downloadUrl: 'https://videos.pexels.com/video-files/123/clip.mp4',
    author: 'Test Author',
    license: 'Pexels License',
    commercialUseAllowed: true,
    attributionRequired: false,
    usageRestrictions: [],
    width: 1920,
    height: 1080,
    durationSec: 6,
    tags: ['horizon'],
    ...overrides,
  }
}

describe('P00 / Gate G1 — Segurança MCP, CLIs, SSRF, Sandbox e Contenção de Caminhos (T01–T04)', () => {
  let broker: RunningCentralBroker | null = null

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p00-sec-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(async () => {
    if (broker) {
      await broker.close()
      broker = null
    }
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  })

  it('[T01/G1] política MCP do Editor usa allowlist positiva real, bloqueia ferramentas pagas/admin/desconhecidas e aplica TTL no Broker', async () => {
    const auditLogPath = path.join(tempRoot, 'broker-audit.jsonl')
    const executor = new AtlasToolsExecutor()
    broker = await startAtlasCentralBroker({ executor, auditLogPath })

    // Mesmo com allowFlowExpansion=true, ferramentas de produção pagas e admin continuam bloqueadas!
    const autonomousWithFlowPolicy = buildEditorMcpSessionToolPolicy({
      permissions: {
        allowFlowExpansion: true,
        allowComfyExpansion: true,
        allowStockFootageSearch: true,
        allowStockDownload: true,
      },
      autonomyMode: 'autonomous_direction',
    })
    expect(Array.isArray(autonomousWithFlowPolicy.allowedTools)).toBe(true)
    expect(autonomousWithFlowPolicy.allowedTools).toContain('get_timeline')
    expect(autonomousWithFlowPolicy.allowedTools).toContain('timeline_apply_patch')
    // Microetapa 01.4: o CostPolicyGate classifica `expansion_request_flow_broll` como `paid`
    // (registro canônico 01.2) e o bloqueia financeiramente em qualquer modo — endurecimento
    // deliberado da Fase 01, registrado no checkpoint físico.
    expect(autonomousWithFlowPolicy.allowedTools).not.toContain('expansion_request_flow_broll')
    expect(autonomousWithFlowPolicy.allowedTools).not.toContain('runpod_start')
    expect(autonomousWithFlowPolicy.allowedTools).not.toContain('comfy_generate_lipsync')
    expect(autonomousWithFlowPolicy.allowedTools).not.toContain('flow_generate_image')
    expect(autonomousWithFlowPolicy.allowedTools).not.toContain('flow_generate_broll')
    expect(autonomousWithFlowPolicy.allowedTools).not.toContain('prepare_dependency')
    expect(autonomousWithFlowPolicy.allowedTools).not.toContain('approve_concept_for_planning')
    expect(autonomousWithFlowPolicy.allowedTools).not.toContain('lock_reference')
    expect(autonomousWithFlowPolicy.allowedTools).not.toContain('record_pilot_qc_acceptance')

    const grant = broker.issueSessionToken('user-p00', 'p00-allowlist', autonomousWithFlowPolicy, {
      ttlMs: 60_000,
    })

    const listRes = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: grant.token,
      request: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    })
    const listedNames = ((listRes.result as { tools?: Array<{ name: string }> })?.tools ?? []).map((t) => t.name)
    expect(listedNames).toContain('get_timeline')
    expect(listedNames).toContain('discover_tools')
    expect(listedNames).not.toContain('runpod_start')
    expect(listedNames).not.toContain('flow_generate_image')
    expect(listedNames).not.toContain('prepare_dependency')
    expect(listedNames).not.toContain('approve_concept_for_planning')

    // Chamada direta a ferramentas bloqueadas e a ferramenta inexistente deve ser barrada com SESSION_TOOL_POLICY_BLOCKED
    for (const forbidden of ['runpod_start', 'flow_generate_image', 'prepare_dependency', 'totally_fake_tool']) {
      const callRes = await forwardRpcToCentralBroker({
        brokerUrl: broker.url,
        brokerToken: grant.token,
        request: {
          jsonrpc: '2.0',
          id: `call-${forbidden}`,
          method: 'tools/call',
          params: { name: forbidden, arguments: {} },
        },
      })
      const resultObj = callRes.result as {
        isError?: boolean
        structuredContent?: { error?: { code?: string } }
      }
      expect(resultObj?.isError).toBe(true)
      expect(resultObj?.structuredContent?.error?.code).toBe('SESSION_TOOL_POLICY_BLOCKED')
    }

    // Modo assistido bloqueia todas as mutações reais (incluindo import_external_asset e execute_creative_code)
    const assistedPolicy = buildEditorMcpSessionToolPolicy({
      permissions: { allowFlowExpansion: true, allowStockDownload: true, allowCreativeCodeLab: true },
      autonomyMode: 'assisted',
    })
    expect(assistedPolicy.allowedTools).not.toContain('timeline_apply_patch')
    expect(assistedPolicy.allowedTools).not.toContain('import_external_asset')
    expect(assistedPolicy.allowedTools).not.toContain('execute_creative_code')
    expect(assistedPolicy.allowedTools).not.toContain('stock_acquire_and_import')
    expect(assistedPolicy.allowedTools).not.toContain('expansion_request_flow_broll')

    // Expiração finita de token (TTL) -> HTTP 401 Expired broker token
    const shortGrant = broker.issueSessionToken('user-p00', 'short-ttl', assistedPolicy, { ttlMs: 35 })
    await new Promise((r) => setTimeout(r, 60))
    const expiredRes = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: shortGrant.token,
      request: { jsonrpc: '2.0', id: 99, method: 'tools/list' },
    })
    expect(expiredRes.error?.code).toBe(-32001)
    expect(expiredRes.error?.message).toMatch(/expired/i)

    // Limpeza de arquivos órfãos `mcp-*.json`
    const mcpTmpDir = path.join(tempRoot, 'mcp-cleanup-test')
    fs.mkdirSync(mcpTmpDir, { recursive: true })
    const oldFile = path.join(mcpTmpDir, 'mcp-old123-deadbeef.json')
    const freshFile = path.join(mcpTmpDir, 'mcp-new456-cafebabe.json')
    fs.writeFileSync(oldFile, '{}', 'utf8')
    fs.writeFileSync(freshFile, '{}', 'utf8')
    const oldTime = new Date(Date.now() - 24 * 60 * 60 * 1000)
    fs.utimesSync(oldFile, oldTime, oldTime)
    const cleaned = cleanupStaleEditorMcpConfigFiles(mcpTmpDir, 12 * 60 * 60 * 1000)
    expect(cleaned.removed).toContain(oldFile)
    expect(cleaned.kept).toContain(freshFile)
    expect(fs.existsSync(oldFile)).toBe(false)
    expect(fs.existsSync(freshFile)).toBe(true)
  })

  it('[T03/G1] Codex CLI nunca usa bypass/danger-full-access nem segredo em argv; Antigravity bloqueia mutação global MCP; Claude sanitiza env', async () => {
    const fakeToken = 'atk_0123456789abcdef0123456789abcdef0123456789abcdef'
    const inv = buildCodexExecInvocation({
      cwd: tempRoot,
      outputFile: path.join(tempRoot, 'out.txt'),
      model: 'gpt-5-codex',
      mcpServers: {
        atlas_editor: {
          command: 'node',
          args: ['D:\\atlas-ai-studio-mcp.mjs', '--stdio'],
          env: {
            ATLAS_BROKER_URL: 'ipc:\\\\.\\pipe\\atlas-test',
            ATLAS_BROKER_TOKEN: fakeToken,
          },
        },
      },
      baseEnv: {
        PATH: process.env.PATH,
        CODEX_HOME: 'C:\\codex-home',
        RUNPOD_API_KEY: 'rpa_super_secret',
        PEXELS_API_KEY: 'pexels_secret',
        PIXABAY_API_KEY: 'pixabay_secret',
        ANTHROPIC_API_KEY: 'sk-ant-secret',
        HF_TOKEN: 'hf_secret',
        AWS_SECRET_ACCESS_KEY: 'aws_secret',
      },
    })

    // Zero bypass / danger-full-access
    expect(inv.args).not.toContain('danger-full-access')
    expect(inv.args).not.toContain('--dangerously-bypass-approvals-and-sandbox')
    expect(inv.args).toContain('--sandbox')
    expect(inv.args[inv.args.indexOf('--sandbox') + 1]).toBe('read-only')
    expect(inv.args).toContain('--ephemeral')

    // Zero segredo em argv; nomes passados via env_vars e valores somente no env filho
    const joinedArgs = inv.args.join(' ')
    expect(joinedArgs).not.toContain(fakeToken)
    expect(joinedArgs).not.toContain('mcp_servers.atlas_editor.env=')
    expect(joinedArgs).toContain('mcp_servers.atlas_editor.env_vars=["ATLAS_BROKER_URL","ATLAS_BROKER_TOKEN"]')
    expect(inv.env.ATLAS_BROKER_TOKEN).toBe(fakeToken)
    expect(inv.env.CODEX_HOME).toBe('C:\\codex-home')

    // Segredos não relacionados do host removidos
    expect(inv.env.RUNPOD_API_KEY).toBeUndefined()
    expect(inv.env.PEXELS_API_KEY).toBeUndefined()
    expect(inv.env.PIXABAY_API_KEY).toBeUndefined()
    expect(inv.env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(inv.env.HF_TOKEN).toBeUndefined()
    expect(inv.env.AWS_SECRET_ACCESS_KEY).toBeUndefined()

    // Tentativa de forçar danger-full-access falha fechado
    expect(() =>
      buildCodexExecInvocation({
        cwd: tempRoot,
        outputFile: path.join(tempRoot, 'out.txt'),
        sandboxMode: 'danger-full-access' as unknown as 'read-only',
      }),
    ).toThrow(/CODEX_UNSAFE_SANDBOX_BLOCKED/)

    // Claude CLI env sanitizado sem vazar segredos de terceiros
    const claudeEnv = buildCleanClaudeCliEnv(
      {
        PATH: process.env.PATH,
        ANTHROPIC_API_KEY: 'sk-ant-secret',
        RUNPOD_API_KEY: 'rpa_secret',
        PEXELS_API_KEY: 'pexels_secret',
        OPENAI_API_KEY: 'sk-openai-secret',
        CLAUDE_CONFIG_DIR: 'C:\\claude-cfg',
      },
      { stripAnthropicApiKey: true },
    )
    expect(claudeEnv.ANTHROPIC_API_KEY).toBeUndefined()
    expect(claudeEnv.RUNPOD_API_KEY).toBeUndefined()
    expect(claudeEnv.PEXELS_API_KEY).toBeUndefined()
    expect(claudeEnv.OPENAI_API_KEY).toBeUndefined()
    expect(claudeEnv.CLAUDE_CONFIG_DIR).toBe('C:\\claude-cfg')

    // Antigravity anexa MCP efêmero por sessão via plugin isolado em sessionWorkdir + --settings
    // (ZERO `agy mcp add`, ZERO mutação em `~/.gemini`, ZERO segredos em argv, ZERO `--dangerously-skip-permissions`, cleanup no finally)
    const fakeAgyBin = path.join(tempRoot, 'agy.exe')
    fs.writeFileSync(fakeAgyBin, 'fake', 'utf8')
    const agy = new AntigravityService()
    vi.spyOn(agy as unknown as { locateBinary: () => Promise<string | null> }, 'locateBinary').mockResolvedValue(
      fakeAgyBin,
    )
    let capturedAgyArgs: string[] = []
    let capturedAgyCwd = ''
    let capturedSettingsPath = ''
    let capturedMcpConfigJson = ''
    let capturedSettingsJson = ''
    const runAgySpy = vi
      .spyOn(agy as unknown as { runAgy: (...a: unknown[]) => Promise<unknown> }, 'runAgy')
      .mockImplementation(async (_bin, args, _timeout, cwd) => {
        capturedAgyArgs = Array.isArray(args) ? (args as string[]) : []
        capturedAgyCwd = String(cwd ?? '')
        const settingsIdx = capturedAgyArgs.indexOf('--settings')
        if (settingsIdx >= 0) {
          capturedSettingsPath = capturedAgyArgs[settingsIdx + 1] ?? ''
          if (capturedSettingsPath && fs.existsSync(capturedSettingsPath)) {
            capturedSettingsJson = fs.readFileSync(capturedSettingsPath, 'utf8')
          }
        }
        const pluginMcpPath = path.join(
          capturedAgyCwd,
          '.agents',
          'plugins',
          'atlas-session-mcp',
          'mcp_config.json',
        )
        if (fs.existsSync(pluginMcpPath)) {
          capturedMcpConfigJson = fs.readFileSync(pluginMcpPath, 'utf8')
        }
        return {
          code: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS',
            structured_output: { ok: true },
            response: '{"ok":true}',
          }),
          stderr: '',
        }
      })

    const agyOut = await agy.runAiStudioStructuredStep({
      schemaFile: 'test.json',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      prompt: 'teste',
      invalidMessage: 'inválido',
      mcpServers: {
        atlas_editor_x: {
          command: 'node',
          args: ['bundle.mjs', '--stdio'],
          env: { ATLAS_BROKER_TOKEN: fakeToken },
        },
      },
    })
    expect(agyOut).toEqual({ ok: true })
    expect(runAgySpy).toHaveBeenCalledTimes(1)
    expect(capturedAgyArgs).toContain('--sandbox')
    expect(capturedAgyArgs).toContain('--settings')
    expect(capturedAgyArgs).not.toContain('--dangerously-skip-permissions')
    expect(capturedAgyArgs.join(' ')).not.toContain(fakeToken)
    expect(capturedAgyArgs.join(' ')).not.toContain('mcp add')
    expect(capturedMcpConfigJson).toContain('"atlas_editor_x"')
    expect(capturedMcpConfigJson).toContain(fakeToken)
    expect(capturedSettingsJson).toContain('mcp(atlas-session-mcp_atlas_editor_x/*)')
    // Cleanup garantido no finally
    expect(capturedSettingsPath).toBeTruthy()
    expect(fs.existsSync(capturedSettingsPath)).toBe(false)
    expect(fs.existsSync(capturedAgyCwd)).toBe(false)

    // Nome de servidor MCP inválido falha fechado
    await expect(
      agy.runAiStudioStructuredStep({
        schemaFile: 'test.json',
        schema: { type: 'object' },
        prompt: 'teste',
        invalidMessage: 'inválido',
        mcpServers: {
          '../evil': {
            command: 'node',
            args: ['bundle.mjs'],
          },
        },
      }),
    ).rejects.toThrow(/ANTIGRAVITY_INVALID_MCP_SERVER_NAME/)
  })

  it('[T03/G1] StockFootageEngine bloqueia SSRF, DNS rebinding, redirect interno, limite de bytes, timeout e traversal em biblioteca pessoal', async () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true)
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true)
    expect(isPrivateOrReservedIp('10.1.2.3')).toBe(true)
    expect(isPrivateOrReservedIp('192.168.0.5')).toBe(true)
    expect(isPrivateOrReservedIp('::1')).toBe(true)
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true)
    expect(isPrivateOrReservedIp('151.101.1.69')).toBe(false)

    // URLs perigosas rejeitadas antes de qualquer fetch
    const dangerousUrls = [
      'http://videos.pexels.com/clip.mp4',
      'file:///C:/Windows/win.ini',
      'https://127.0.0.1/secret.mp4',
      'https://localhost/secret.mp4',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.1/internal.mp4',
      'https://[::1]/internal.mp4',
      'https://user:pass@videos.pexels.com/clip.mp4',
      'https://videos.pexels.com:8443/clip.mp4',
      'https://2130706433/clip.mp4',
    ]
    for (const bad of dangerousUrls) {
      const check = await validateSafeExternalDownloadUrl(bad, { skipDnsLookup: true })
      expect(check.allowed, `esperava bloqueio de ${bad}`).toBe(false)
    }

    // DNS rebinding para IP privado bloqueado
    const rebindCheck = await validateSafeExternalDownloadUrl('https://evil.example.com/clip.mp4', {
      dnsLookup: async () => ['127.0.0.1'],
    })
    expect(rebindCheck.allowed).toBe(false)

    // Extensão maliciosa sanitizada para allowlist
    expect(sanitizeMediaExtension('https://videos.pexels.com/payload.exe?x=1', 'video')).toBe('.mp4')
    expect(sanitizeMediaExtension('https://images.pexels.com/payload.svg', 'image')).toBe('.jpg')
    expect(sanitizeMediaExtension('https://videos.pexels.com/clip.webm', 'video')).toBe('.webm')

    // 1. Redirect de HTTPS público para loopback bloqueado
    const redirectFetch = vi.fn(async () => ({
      ok: false,
      status: 302,
      headers: { get: (k: string) => (k.toLowerCase() === 'location' ? 'https://127.0.0.1/internal.mp4' : null) },
      json: async () => ({}),
      text: async () => '',
      arrayBuffer: async () => new ArrayBuffer(0),
    }))
    const stockRedirect = new StockFootageEngineService({
      fetchImpl: redirectFetch,
      secretStore: null,
      sharedCacheDir: null,
    })
    await expect(
      stockRedirect.acquireLicensedCandidate({
        candidate: makeValidCandidate(),
        destinationDir: path.join(tempRoot, 'dest-redir'),
        narrativePurpose: 'teste ssrf redirect',
      }),
    ).rejects.toThrow(/SSRF_BLOCKED/)

    // 2. Limite de bytes excedido bloqueado
    const hugeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: (k: string) => (k.toLowerCase() === 'content-length' ? '9999999' : null) },
      json: async () => ({}),
      text: async () => '',
      arrayBuffer: async () => new ArrayBuffer(1024),
    }))
    const stockSize = new StockFootageEngineService({
      fetchImpl: hugeFetch,
      downloadMaxBytes: 1024,
      secretStore: null,
      sharedCacheDir: null,
    })
    await expect(
      stockSize.acquireLicensedCandidate({
        candidate: makeValidCandidate({ id: 'cand-huge' }),
        destinationDir: path.join(tempRoot, 'dest-size'),
        narrativePurpose: 'teste limite bytes',
      }),
    ).rejects.toThrow(/DOWNLOAD_SIZE_LIMIT_EXCEEDED/)

    // 3. Timeout de download bloqueado
    const slowFetch = vi.fn(
      () =>
        new Promise<{
          ok: boolean
          status: number
          json: () => Promise<unknown>
          text: () => Promise<string>
          arrayBuffer: () => Promise<ArrayBuffer>
        }>((resolve) => {
          setTimeout(
            () =>
              resolve({
                ok: true,
                status: 200,
                json: async () => ({}),
                text: async () => '',
                arrayBuffer: async () => new ArrayBuffer(64),
              }),
            500,
          )
        }),
    )
    const stockTimeout = new StockFootageEngineService({
      fetchImpl: slowFetch,
      downloadTimeoutMs: 40,
      secretStore: null,
      sharedCacheDir: null,
    })
    await expect(
      stockTimeout.acquireLicensedCandidate({
        candidate: makeValidCandidate({ id: 'cand-slow' }),
        destinationDir: path.join(tempRoot, 'dest-timeout'),
        narrativePurpose: 'teste timeout',
      }),
    ).rejects.toThrow(/DOWNLOAD_TIMEOUT/)

    // 4. Personal library bloqueia leitura fora da raiz registrada
    const allowedLibDir = path.join(tempRoot, 'lib-ok')
    const outsideDir = path.join(tempRoot, 'outside-secret')
    fs.mkdirSync(allowedLibDir, { recursive: true })
    fs.mkdirSync(outsideDir, { recursive: true })
    const secretFile = path.join(outsideDir, 'private.mp4')
    fs.writeFileSync(secretFile, Buffer.alloc(128, 0x55))

    const stockPersonal = new StockFootageEngineService({ secretStore: null, sharedCacheDir: null })
    stockPersonal.registerPersonalLibrary({
      id: 'lib-1',
      name: 'Acervo Autorizado',
      rootDir: allowedLibDir,
      defaultAuthor: 'Autor',
      defaultLicense: 'Personal Owned',
    })
    await expect(
      stockPersonal.acquireLicensedCandidate({
        candidate: makeValidCandidate({
          id: 'cand-escape',
          origin: 'personal_library',
          downloadUrl: secretFile,
          url: secretFile,
          previewUrl: secretFile,
          license: 'Personal Owned',
        }),
        destinationDir: path.join(tempRoot, 'dest-personal'),
        narrativePurpose: 'teste traversal personal library',
      }),
    ).rejects.toThrow(/PERSONAL_LIBRARY_PATH_BLOCKED/)
  })

  it('[T04/G1] contenção de caminhos bloqueia UNC, device paths, NTFS ADS, traversal, Motion sem file:/limites e Neural sem root auto-derivada', async () => {
    const allowedDir = path.join(tempRoot, 'allowed-ws')
    const outsideDir = path.join(tempRoot, 'outside-ws')
    fs.mkdirSync(allowedDir, { recursive: true })
    fs.mkdirSync(outsideDir, { recursive: true })
    const outsideFile = path.join(outsideDir, 'secret.txt')
    fs.writeFileSync(outsideFile, 'top-secret', 'utf8')

    // Sintaxes perigosas Windows/POSIX
    expect(hasDangerousPathSyntax('\\\\evil-server\\share\\file.mp4')).toBeTruthy()
    expect(hasDangerousPathSyntax('\\\\?\\C:\\Windows\\win.ini')).toBeTruthy()
    expect(hasDangerousPathSyntax('\\\\.\\PhysicalDrive0')).toBeTruthy()
    expect(hasDangerousPathSyntax(path.join(allowedDir, 'clip.mp4:hiddenstream'))).toBeTruthy()
    expect(hasDangerousPathSyntax(path.join(allowedDir, 'CON.txt'))).toBeTruthy()
    expect(hasDangerousPathSyntax(`${allowedDir}\0.mp4`)).toBeTruthy()

    expect(validateContainedPath(path.join(allowedDir, '..', 'outside-ws', 'secret.txt'), [allowedDir]).allowed).toBe(
      false,
    )
    expect(validateContainedPath(path.join(allowedDir, '.env'), [allowedDir]).allowed).toBe(false)
    expect(validateContainedPath(path.join(allowedDir, 'ok.mp4'), [allowedDir]).allowed).toBe(true)

    // Junction/symlink escape test (Windows junction não exige privilégio de administrador)
    const escapeLink = path.join(allowedDir, 'link-out')
    let symlinkCreated = false
    try {
      fs.symlinkSync(outsideDir, escapeLink, process.platform === 'win32' ? 'junction' : 'dir')
      symlinkCreated = true
    } catch {
      symlinkCreated = false
    }
    if (symlinkCreated) {
      const escapeCheck = validateContainedPath(path.join(escapeLink, 'secret.txt'), [allowedDir])
      expect(escapeCheck.allowed).toBe(false)
    }

    // validateSandboxPathAccess rejeita UNC, device e ADS
    const runtimeHome = path.join(tempRoot, 'rt-motion')
    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const sandboxSvc = new CreativeSandboxService(runtime)
    const sandboxPolicy = sandboxSvc.createProductionSandbox({
      projectId: 'p00',
      runId: 'r00',
      authorizedProjectMediaRoots: [allowedDir],
      authorizedOutputRoots: [allowedDir],
      runtimeHomeOverride: runtimeHome,
    })
    expect(validateSandboxPathAccess('\\\\server\\share\\x.mp4', 'read', sandboxPolicy).allowed).toBe(false)
    expect(validateSandboxPathAccess('\\\\?\\C:\\Windows\\win.ini', 'read', sandboxPolicy).allowed).toBe(false)
    expect(
      validateSandboxPathAccess(path.join(allowedDir, 'clip.mp4:ads'), 'read', sandboxPolicy).allowed,
    ).toBe(false)

    // MotionCompositionEngine: limites rígidos + zero `file:` CSP + bloqueio de audioFeaturesJsonPath externo
    const motion = new MotionCompositionEngine(runtime)

    expect(() =>
      validateCompositionBounds({
        compositionId: 'too-big',
        engine: 'hyperframes_html',
        title: 'Big',
        width: 8192,
        height: 4320,
        fps: 30,
        durationSec: 2,
        transparentBackground: true,
        outputFormat: 'webm_vp9_alpha',
        htmlSource: '<div>hi</div>',
        parameters: {},
        version: 1,
        projectId: 'p00',
      }),
    ).toThrow(/COMPOSITION_LIMIT_EXCEEDED/)

    expect(() =>
      validateCompositionBounds({
        compositionId: 'too-long',
        engine: 'hyperframes_html',
        title: 'Long',
        width: 1280,
        height: 720,
        fps: 60,
        durationSec: 60,
        transparentBackground: true,
        outputFormat: 'webm_vp9_alpha',
        htmlSource: '<div>hi</div>',
        parameters: {},
        version: 1,
        projectId: 'p00',
      }),
    ).toThrow(/COMPOSITION_LIMIT_EXCEEDED/)

    const html = motion.buildSelfContainedDocument(
      {
        compositionId: 'safe-csp',
        engine: 'hyperframes_html',
        title: 'Safe',
        width: 640,
        height: 360,
        fps: 24,
        durationSec: 1,
        transparentBackground: true,
        outputFormat: 'webm_vp9_alpha',
        htmlSource: '<div>Safe</div>',
        parameters: {},
        version: 1,
        projectId: 'p00',
      },
      { runtimeHomeOverride: runtimeHome },
    )
    expect(html).toContain("connect-src 'none'")
    expect(html).not.toContain('file:')

    expect(() =>
      motion.buildSelfContainedDocument(
        {
          compositionId: 'bad-audio-json',
          engine: 'hyperframes_html',
          title: 'Bad',
          width: 640,
          height: 360,
          fps: 24,
          durationSec: 1,
          transparentBackground: true,
          outputFormat: 'webm_vp9_alpha',
          htmlSource: '<div>Bad</div>',
          parameters: {},
          audioFeaturesJsonPath: outsideFile,
          version: 1,
          projectId: 'p00',
        },
        { runtimeHomeOverride: runtimeHome },
      ),
    ).toThrow(/COMPOSITION_AUDIO_FEATURES_PATH_BLOCKED/)

    // NeuralMediaWorkerService não deriva mais roots a partir do caminho arbitrário do chamador
    const fakePyDir = path.join(runtimeHome, 'envs', 'python-vision', process.platform === 'win32' ? 'Scripts' : 'bin')
    fs.mkdirSync(fakePyDir, { recursive: true })
    fs.writeFileSync(path.join(fakePyDir, process.platform === 'win32' ? 'python.exe' : 'python'), 'fake', 'utf8')
    const neural = new NeuralMediaWorkerService(runtime, sandboxSvc)
    await expect(
      neural.upscaleAndRestore({
        inputPath: outsideFile,
        outputPath: path.join(outsideDir, 'escaped.png'),
        projectId: 'p00-neural',
        runtimeHomeOverride: runtimeHome,
      }),
    ).rejects.toThrow(/CREATIVE_SANDBOX_BLOCKED/)

    // CreativeRuntimeMcpExtension bloqueia import_external_asset e stock_get_provenance_ledger fora das raízes autorizadas
    const ext = createCreativeRuntimeMcpExtension({
      runtimeService: runtime,
      runtimeHomeOverride: runtimeHome,
    })
    const badImport = await ext.execute('import_external_asset', {
      editorProjectId: 'ed-1',
      filePath: path.resolve(process.cwd(), 'package.json'),
      originKind: 'creative_code_lab',
    })
    expect(badImport.status).toBe('fatal_error')
    expect(badImport.error?.code).toBe('PATH_CONTAINMENT_BLOCKED')

    const badLedger = await ext.execute('stock_get_provenance_ledger', {
      destinationDir: path.resolve(process.cwd(), 'src'),
    })
    expect(badLedger.status).toBe('fatal_error')
    expect(badLedger.error?.code).toBe('PATH_CONTAINMENT_BLOCKED')
  })

  it('[T02/G1] transporte real MCP Stdio (bundle dist-electron/atlas-ai-studio-mcp.mjs --stdio -> Central Broker) responde initialize, tools/list, tools/call e recupera JSON malformado', async () => {
    const bundlePath = path.resolve(process.cwd(), 'dist-electron', 'atlas-ai-studio-mcp.mjs')
    expect(fs.existsSync(bundlePath)).toBe(true)

    const executor = new AtlasToolsExecutor()
    broker = await startAtlasCentralBroker({ executor })
    const policy = buildEditorMcpSessionToolPolicy({
      permissions: { allowFlowExpansion: false, allowStockDownload: false },
      autonomyMode: 'assisted',
    })
    const grant = broker.issueSessionToken('user-canary', 'p00-stdio-canary', policy, { ttlMs: 60_000 })

    const child = spawn(process.execPath, [bundlePath, '--stdio'], {
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        ATLAS_BROKER_URL: broker.url,
        ATLAS_BROKER_TOKEN: grant.token,
        ATLAS_USER_DATA_DIR: tempRoot,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    const responses: Array<Record<string, unknown>> = []
    let stdoutBuf = ''
    const waitForCount = (expected: number, timeoutMs = 15_000) =>
      new Promise<void>((resolve, reject) => {
        if (responses.length >= expected) {
          resolve()
          return
        }
        const deadline = Date.now() + timeoutMs
        const timer = setInterval(() => {
          if (responses.length >= expected) {
            clearInterval(timer)
            resolve()
          } else if (Date.now() > deadline) {
            clearInterval(timer)
            reject(new Error(`Timeout aguardando ${expected} respostas MCP (recebidas: ${responses.length})`))
          }
        }, 25)
      })

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdoutBuf += chunk
      let idx = stdoutBuf.indexOf('\n')
      while (idx >= 0) {
        const line = stdoutBuf.slice(0, idx).trim()
        stdoutBuf = stdoutBuf.slice(idx + 1)
        idx = stdoutBuf.indexOf('\n')
        if (!line) continue
        responses.push(JSON.parse(line) as Record<string, unknown>)
      }
    })

    try {
      const send = (obj: unknown) => child.stdin.write(`${JSON.stringify(obj)}\n`, 'utf8')
      send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'p00-canary', version: '1.0' } } })
      send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
      send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'discover_tools', arguments: {} } })
      send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'runpod_start', arguments: {} } })
      // Envia linha JSON malformada e logo depois um ping válido para provar resiliência do proxy stdio
      child.stdin.write('{bad-json\n', 'utf8')
      send({ jsonrpc: '2.0', id: 5, method: 'ping' })

      await waitForCount(6)

      const initRes = responses.find((r) => r.id === 1) as { result?: { serverInfo?: { name?: string } } }
      expect(initRes?.result?.serverInfo?.name).toBeTruthy()

      const listRes = responses.find((r) => r.id === 2) as { result?: { tools?: Array<{ name: string }> } }
      const toolNames = (listRes?.result?.tools ?? []).map((t) => t.name)
      expect(toolNames).toContain('discover_tools')
      expect(toolNames).toContain('get_timeline')
      expect(toolNames).not.toContain('runpod_start')
      expect(toolNames).not.toContain('timeline_apply_patch')

      const okCall = responses.find((r) => r.id === 3) as { result?: { isError?: boolean } }
      expect(okCall?.result?.isError).not.toBe(true)

      const blockedCall = responses.find((r) => r.id === 4) as {
        result?: { isError?: boolean; structuredContent?: { error?: { code?: string } } }
      }
      expect(blockedCall?.result?.isError).toBe(true)
      expect(blockedCall?.result?.structuredContent?.error?.code).toBe('SESSION_TOOL_POLICY_BLOCKED')

      const parseErr = responses.find((r) => r.id === null) as { error?: { code?: number } }
      expect(parseErr?.error?.code).toBe(-32700)

      const pingRes = responses.find((r) => r.id === 5) as { result?: Record<string, unknown> }
      expect(pingRes?.result).toBeDefined()

      const receipts = broker.getSessionToolEvents(grant.token)
      expect(receipts.some((e) => e.toolName === 'discover_tools' && e.status === 'ok')).toBe(true)
      expect(receipts.some((e) => e.toolName === 'runpod_start' && e.status === 'error')).toBe(true)
    } finally {
      child.stdin.end()
      child.kill()
    }
  }, 20_000)
})
