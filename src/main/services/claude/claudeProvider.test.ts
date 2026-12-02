import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (plain: string) => Buffer.from(plain, 'utf8'),
    decryptString: (buf: Buffer) => buf.toString('utf8'),
  },
  app: {
    getPath: () => tempRoot || os.tmpdir(),
  },
}))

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

vi.mock('../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import {
  buildClaudeCliAliasCatalog,
  CLAUDE_AGENT_SDK_COMPLIANCE,
  resolveEditingDirectorSelection,
} from '../../../shared/agents/claude'
import {
  parseClaudeCliCapabilities,
  resolveAgentCapabilities,
} from '../../../shared/agents/capabilities'
import type { AgentModelInfo, AgentProviderId, AgentReasoningEffort } from '../../../shared/agents/types'
import { settingsRepository } from '../../repositories/settingsRepository'
import { AgentModelCache } from '../agents/AgentModelCache'
import { AgentModelCatalog } from '../agents/AgentModelCatalog'
import type { AgentModelProvider, CliResult } from '../agents/AgentModelProvider'
import { ClaudeModelProvider } from '../agents/ClaudeModelProvider'
import { AiStudioProductionOrchestrator } from '../aiStudio/AiStudioProductionOrchestrator'
import {
  CLAUDE_SECRET_ENC_KEY,
  CLAUDE_SECRET_PLAIN_KEY,
  ClaudeSecretStore,
  maskAnthropicApiKey,
  validateAnthropicApiKeyFormat,
  type ClaudeSecretCodec,
} from './claudeSecretStore'
import {
  ClaudeService,
  parseAnthropicApiModelsResponse,
  parseClaudeAuthStatusOutput,
  parseClaudeMcpListOutput,
  parseClaudeVersionOutput,
} from './ClaudeService'

const REALISTIC_CLAUDE_HELP = `
Usage: claude [options] [command] [prompt]

Options:
  --add-dir <directories...>       Additional directories to allow tool access to
  --allowedTools <tools...>        Comma or space-separated list of tool names to allow
  --disallowedTools <tools...>     Comma or space-separated list of tool names to deny
  --bare                           Minimal mode: skips hooks, LSP, plugins, OAuth/keychain reads
  --effort <level>                 Effort level for the current session (low, medium, high, xhigh, max)
  --json-schema <schema>           JSON Schema for structured output validation
  --max-budget-usd <amount>        Maximum dollar amount to spend on API calls
  --mcp-config <configs...>        Load MCP servers from JSON files or strings
  --model <model>                  Model for the current session. Provide an alias for the latest model (e.g. 'fable', 'opus', 'sonnet') or a model's full name
  --output-format <format>         Output format: "text", "json", or "stream-json"
`

function createMockDpapiCodec(): ClaudeSecretCodec {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`dpapi::${Buffer.from(plain, 'utf8').toString('hex')}`, 'utf8'),
    decryptString: (buf) => {
      const raw = buf.toString('utf8')
      if (!raw.startsWith('dpapi::')) throw new Error('Invalid ciphertext')
      return Buffer.from(raw.slice('dpapi::'.length), 'hex').toString('utf8')
    },
  }
}

function fakeOtherProvider(id: AgentProviderId, modelId: string): AgentModelProvider {
  let current = modelId
  let effort = 'medium'
  return {
    id,
    getStatus: async () => ({ version: '1.0.0', connected: true }),
    getVersion: async () => '1.0.0',
    getAuthFingerprint: async () => `${id}:ok`,
    getCurrentModel: async () => current,
    listModels: async () => ({
      models: [{ id: modelId, label: modelId }],
      source: 'cli',
      error: null,
    }),
    setDefaultModel: async (m) => {
      current = m
    },
    listReasoningEfforts: async (): Promise<AgentReasoningEffort[]> => [
      { id: 'medium', label: 'Médio' },
    ],
    getCurrentReasoningEffort: async () => effort,
    setReasoningEffort: async (e) => {
      effort = e
    },
  }
}

describe('Claude AI Film Director — Etapa 1 (Claude Provider)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-claude-provider-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  describe('Parsers oficiais do Claude Code CLI e Anthropic API', () => {
    it('extrai versão semver, flags reais de --help (MCP, effort, bare, model aliases) e lista MCP', () => {
      expect(parseClaudeVersionOutput('2.1.325 (Claude Code)\n')).toBe('2.1.325')

      const caps = parseClaudeCliCapabilities(REALISTIC_CLAUDE_HELP)
      expect(caps.addDir).toBe(true)
      expect(caps.mcpConfig).toBe(true)
      expect(caps.allowedTools).toBe(true)
      expect(caps.disallowedTools).toBe(true)
      expect(caps.bareMode).toBe(true)
      expect(caps.streamJson).toBe(true)
      expect(caps.jsonSchema).toBe(true)
      expect(caps.maxBudgetUsd).toBe(true)
      expect(caps.effortLevels.map((e) => e.id)).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
      expect(caps.modelAliases).toEqual(expect.arrayContaining(['fable', 'opus', 'sonnet']))

      const aliases = buildClaudeCliAliasCatalog(caps.modelAliases)
      expect(aliases.map((m) => m.id)).toEqual(expect.arrayContaining(['opus', 'sonnet', 'haiku', 'fable']))

      const servers = parseClaudeMcpListOutput(
        'Checking MCP server health...\natlas-studio: connected (stdio)\nfilesystem: connected\n',
      )
      expect(servers).toEqual([
        { name: 'atlas-studio', status: 'connected (stdio)' },
        { name: 'filesystem', status: 'connected' },
      ])
    })

    it('interpreta JSON nativo de `claude auth status` e sinaliza risco de override de ANTHROPIC_API_KEY', () => {
      const loggedOut = parseClaudeAuthStatusOutput(
        JSON.stringify({
          loggedIn: false,
          authMethod: 'none',
          apiProvider: 'firstParty',
        }),
        '',
        true,
      )
      expect(loggedOut.loggedIn).toBe(false)
      expect(loggedOut.authMethod).toBeNull()
      expect(loggedOut.envApiKeyOverrideRisk).toBe(true)

      const loggedIn = parseClaudeAuthStatusOutput(
        JSON.stringify({
          loggedIn: true,
          authMethod: 'claude.ai',
          apiProvider: 'firstParty',
          email: 'diretor@atlas.studio',
          subscriptionType: 'max',
          loginExpiresAt: '2027-01-01T00:00:00Z',
        }),
        '',
        false,
      )
      expect(loggedIn.loggedIn).toBe(true)
      expect(loggedIn.authMethod).toBe('claude.ai')
      expect(loggedIn.email).toBe('diretor@atlas.studio')
      expect(loggedIn.subscriptionType).toBe('max')
      expect(loggedIn.loginExpiresAt).toBe('2027-01-01T00:00:00Z')
    })

    it('interpreta modelos e cabeçalhos oficiais de limite da Anthropic API sem inventar dados', () => {
      const headers = new Headers({
        'anthropic-ratelimit-requests-remaining': '48',
        'anthropic-ratelimit-tokens-remaining': '95000',
        'anthropic-ratelimit-requests-reset': '2026-12-02T19:00:00Z',
      })
      const parsed = parseAnthropicApiModelsResponse(
        {
          data: [
            { id: 'claude-opus-4-6', display_name: 'Claude Opus 4.6' },
            { id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6' },
          ],
        },
        headers,
      )
      expect(parsed.models.map((m) => m.id)).toEqual(['claude-opus-4-6', 'claude-sonnet-4-6'])
      expect(parsed.models[0]?.inputModalities).toEqual(['text', 'image'])
      expect(parsed.usageLimits.reported).toBe(true)
      expect(parsed.usageLimits.requestsRemaining).toBe(48)
      expect(parsed.usageLimits.tokensRemaining).toBe(95000)
      expect(parsed.usageLimits.resetAt).toBe('2026-12-02T19:00:00Z')
    })
  })

  describe('ClaudeSecretStore — cifragem DPAPI e isolamento de segredos', () => {
    it('valida formato sk-ant-..., cifra com DPAPI, migra plaintext e nunca expõe em settingsRepository.get()', () => {
      expect(validateAnthropicApiKeyFormat('').valid).toBe(false)
      expect(validateAnthropicApiKeyFormat('openai-key-1234567890123456').valid).toBe(false)
      expect(validateAnthropicApiKeyFormat('sk-ant-api03-has space 1234567890').valid).toBe(false)
      expect(validateAnthropicApiKeyFormat('sk-ant-api03-testkey1234567890abcdef').valid).toBe(true)
      expect(maskAnthropicApiKey('sk-ant-api03-testkey1234567890abcdef')).toBe('sk-ant-api…cdef')

      // Primeiro grava em plaintext (codec indisponível)
      const plainStore = new ClaudeSecretStore(() => null)
      const sampleKey = 'sk-ant-api03-supersecretkey9876543210'
      const savedPlain = plainStore.saveApiKey(sampleKey)
      expect(savedPlain.mode).toBe('plaintext')

      // Verifica que settingsRepository.get() NUNCA expõe a chave nem chaves privadas
      const publicSettings = settingsRepository.get() as unknown as Record<string, unknown>
      expect(publicSettings[CLAUDE_SECRET_ENC_KEY]).toBeUndefined()
      expect(publicSettings[CLAUDE_SECRET_PLAIN_KEY]).toBeUndefined()
      expect(JSON.stringify(publicSettings)).not.toContain(sampleKey)

      // settingsRepository.update() não deve corromper nem apagar o segredo
      settingsRepository.update({ defaultClaudeModel: 'sonnet' })
      expect(plainStore.readApiKeyForMainProcess().apiKey).toBe(sampleKey)

      // Ao ativar codec DPAPI, migra automaticamente de plaintext para cifrado
      const dpapiStore = new ClaudeSecretStore(() => createMockDpapiCodec())
      const migrated = dpapiStore.readApiKeyForMainProcess()
      expect(migrated.apiKey).toBe(sampleKey)
      expect(migrated.mode).toBe('encrypted')

      const encRow = activeDb!
        .prepare('SELECT value FROM settings WHERE key = ?')
        .get(CLAUDE_SECRET_ENC_KEY) as { value?: string } | undefined
      const plainRow = activeDb!
        .prepare('SELECT value FROM settings WHERE key = ?')
        .get(CLAUDE_SECRET_PLAIN_KEY) as { value?: string } | undefined
      expect(encRow?.value).toBeTruthy()
      expect(encRow?.value).not.toContain(sampleKey)
      expect(plainRow).toBeUndefined()

      // clearApiKey remove tudo
      dpapiStore.clearApiKey()
      expect(dpapiStore.getPublicSummary().configured).toBe(false)
    })
  })

  describe('ClaudeService — detecção real, modalidades oficiais, auth e segurança', () => {
    it('reporta not_found honestamente quando CLI não está instalado e nenhuma API Key existe', async () => {
      const service = new ClaudeService({
        secretStore: new ClaudeSecretStore(() => createMockDpapiCodec()),
        locateBinary: () => null,
        resolveAtlasMcpBundlePath: () => null,
        hasEnvAnthropicApiKey: () => false,
      })

      const status = await service.healthCheck()
      expect(status.connected).toBe(false)
      expect(status.authState).toBe('not_found')
      expect(status.activeModality).toBe('none')
      expect(status.cliInstalled).toBe(false)
      expect(status.agentSdk.consumerOAuthAllowed).toBe(false)
      expect(status.agentSdk.requiresApiKey).toBe(true)
      expect(status.capabilities.supportsText).toBe(true)
      expect(status.capabilities.supportsImages).toBe(false)
      expect(status.capabilities.mediaDelivery).toBe('none')
      expect(status.capabilities.supportsAudio).toBe(false)
      expect(status.capabilities.supportsVideo).toBe(false)
    })

    it('detecta Claude Code CLI autenticado, isola ANTHROPIC_API_KEY e prioriza CLI em modo auto', async () => {
      const secretStore = new ClaudeSecretStore(() => createMockDpapiCodec())
      secretStore.saveApiKey('sk-ant-api03-savedkey0123456789abcdef')

      const cliCalls: Array<{ args: string[]; strip?: boolean }> = []
      const mockFetch = vi.fn()
      const service = new ClaudeService({
        secretStore,
        locateBinary: () => 'C:\\Users\\Test\\.local\\bin\\claude.exe',
        resolveAtlasMcpBundlePath: () => 'C:\\Projetos\\AtlasStudio-dev\\dist-electron\\atlas-ai-studio-mcp.mjs',
        hasEnvAnthropicApiKey: () => true,
        fetchImpl: mockFetch as unknown as typeof fetch,
        runCli: async (_bin, args, _timeout, opts): Promise<CliResult> => {
          cliCalls.push({ args, strip: opts?.stripAnthropicApiKey })
          if (args[0] === '--version') return { stdout: '2.1.325 (Claude Code)', stderr: '', code: 0 }
          if (args[0] === '--help') return { stdout: REALISTIC_CLAUDE_HELP, stderr: '', code: 0 }
          if (args[0] === 'auth' && args[1] === 'status') {
            return {
              stdout: JSON.stringify({
                loggedIn: true,
                authMethod: 'claude.ai',
                apiProvider: 'firstParty',
                email: 'cineasta@atlas.studio',
                subscriptionType: 'max',
              }),
              stderr: '',
              code: 0,
            }
          }
          if (args[0] === 'mcp' && args[1] === 'list') {
            return { stdout: 'atlas-studio: connected\n', stderr: '', code: 0 }
          }
          return { stdout: '', stderr: '', code: 0 }
        },
      })

      const status = await service.healthCheck({ probeApiModels: true })
      expect(status.connected).toBe(true)
      expect(status.activeModality).toBe('claude_cli')
      expect(status.cliVersion).toBe('2.1.325')
      expect(status.cliAuth.envApiKeyOverrideRisk).toBe(true)
      expect(status.mcp.supportsMcpConfig).toBe(true)
      expect(status.mcp.atlasMcpBundleReady).toBe(true)
      expect(status.mcp.configuredServers).toEqual([{ name: 'atlas-studio', status: 'connected' }])
      expect(status.reasoningEfforts.map((e) => e.id)).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
      expect(status.usageLimits.reported).toBe(true)
      expect(status.usageLimits.subscriptionType).toBe('max')
      // Todas as chamadas CLI isolam ANTHROPIC_API_KEY para não gerar cobrança surpresa
      expect(cliCalls.every((c) => c.strip === true)).toBe(true)
      // Em modo auto com CLI autenticado, NÃO faz chamada de API
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('valida Anthropic API oficial via GET /v1/models (sem inferência paga) e redige segredos em erros', async () => {
      const secretStore = new ClaudeSecretStore(() => createMockDpapiCodec())
      const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
        expect(url).toBe('https://api.anthropic.com/v1/models?limit=100')
        expect(init?.method).toBe('GET')
        return new Response(
          JSON.stringify({
            data: [
              { id: 'claude-opus-4-6', display_name: 'Claude Opus 4.6' },
              { id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6' },
            ],
          }),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'anthropic-ratelimit-requests-remaining': '99',
              'anthropic-ratelimit-tokens-remaining': '150000',
            },
          },
        )
      })

      const service = new ClaudeService({
        secretStore,
        locateBinary: () => null,
        resolveAtlasMcpBundlePath: () => null,
        hasEnvAnthropicApiKey: () => false,
        fetchImpl: mockFetch as unknown as typeof fetch,
      })

      const status = await service.saveApiKey('sk-ant-api03-validkey0000000000000000')
      expect(status.connected).toBe(true)
      expect(status.activeModality).toBe('anthropic_api')
      expect(status.apiValidated).toBe(true)
      expect(status.apiKeyStorageMode).toBe('encrypted')
      expect(status.usageLimits.reported).toBe(true)
      expect(status.usageLimits.requestsRemaining).toBe(99)
      expect(status.capabilities.mediaDelivery).toBe('api-vision')
      expect(status.capabilities.supportsVideo).toBe(false)
      expect(status.capabilities.supportsAudio).toBe(false)
      expect(service.getCachedApiModels().map((m) => m.id)).toEqual([
        'claude-opus-4-6',
        'claude-sonnet-4-6',
      ])

      // Testa rejeição 401
      const rejectedService = new ClaudeService({
        secretStore,
        locateBinary: () => null,
        fetchImpl: (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch,
      })
      const rejected = await rejectedService.healthCheck({ probeApiModels: true })
      expect(rejected.connected).toBe(false)
      expect(rejected.authState).toBe('error')
      expect(rejected.message).toContain('401')

      // Testa redação de chave caso um erro de rede contenha sk-ant-...
      const leakGuardService = new ClaudeService({
        secretStore,
        locateBinary: () => null,
        fetchImpl: (async () => {
          throw new Error('Request failed with key sk-ant-api03-shouldnotleak999999')
        }) as unknown as typeof fetch,
      })
      const errStatus = await leakGuardService.healthCheck({ probeApiModels: true })
      expect(errStatus.message).not.toContain('sk-ant-api03-shouldnotleak999999')
      expect(errStatus.message).toContain('[REDACTED]')
    })

    it('inicia e cancela fluxo oficial `claude auth login` e faz logout via `claude auth logout`', async () => {
      const cliCommands: string[][] = []
      let loggedIn = false
      const fakeChild = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        kill: vi.fn(() => true),
      }) as unknown as ChildProcess

      const service = new ClaudeService({
        secretStore: new ClaudeSecretStore(() => createMockDpapiCodec()),
        locateBinary: () => 'C:\\Users\\Test\\.local\\bin\\claude.exe',
        hasEnvAnthropicApiKey: () => false,
        runCli: async (_bin, args): Promise<CliResult> => {
          cliCommands.push(args)
          if (args[0] === '--version') return { stdout: '2.1.325', stderr: '', code: 0 }
          if (args[0] === '--help') return { stdout: REALISTIC_CLAUDE_HELP, stderr: '', code: 0 }
          if (args[0] === 'auth' && args[1] === 'status') {
            return { stdout: JSON.stringify({ loggedIn }), stderr: '', code: 0 }
          }
          if (args[0] === 'auth' && args[1] === 'logout') {
            loggedIn = false
            return { stdout: 'Logged out', stderr: '', code: 0 }
          }
          return { stdout: '', stderr: '', code: 0 }
        },
        spawnLogin: () => {
          setTimeout(() => {
            fakeChild.stdout?.emit('data', Buffer.from('Open https://claude.ai/oauth/authorize?code=test'))
          }, 20)
          return fakeChild
        },
      })

      const started = await service.loginStart()
      expect(started.started).toBe(true)
      expect(started.authUrl).toBe('https://claude.ai/oauth/authorize?code=test')
      expect(service.getStatus().authState).toBe('authenticating')

      service.loginCancel()
      expect(fakeChild.kill).toHaveBeenCalled()
      expect(service.getStatus().authState).toBe('not_authenticated')

      loggedIn = true
      const afterLogout = await service.logout()
      expect(cliCommands.some((c) => c[0] === 'auth' && c[1] === 'logout')).toBe(true)
      expect(afterLogout.cliAuth.loggedIn).toBe(false)
    })
  })

  describe('Capacidades multimodais honestas + AgentModelCatalog unificado', () => {
    it('nunca presume vídeo/áudio nativos no Claude e integra ClaudeModelProvider com Codex e Antigravity', async () => {
      const cliCaps = resolveAgentCapabilities({
        provider: 'claude',
        cli: { addDir: true, imageFlag: false },
        claudeModality: 'claude_cli',
      })
      expect(cliCaps.supportsText).toBe(true)
      expect(cliCaps.supportsImages).toBe(true)
      expect(cliCaps.supportsAudio).toBe(false)
      expect(cliCaps.supportsVideo).toBe(false)
      expect(cliCaps.mediaDelivery).toBe('workspace-files')

      const apiCaps = resolveAgentCapabilities({
        provider: 'claude',
        claudeModality: 'anthropic_api',
      })
      expect(apiCaps.mediaDelivery).toBe('api-vision')
      expect(apiCaps.supportsAudio).toBe(false)
      expect(apiCaps.supportsVideo).toBe(false)

      const secretStore = new ClaudeSecretStore(() => createMockDpapiCodec())
      const claudeService = new ClaudeService({
        secretStore,
        locateBinary: () => 'C:\\Users\\Test\\.local\\bin\\claude.exe',
        hasEnvAnthropicApiKey: () => false,
        runCli: async (_bin, args): Promise<CliResult> => {
          if (args[0] === '--version') return { stdout: '2.1.325', stderr: '', code: 0 }
          if (args[0] === '--help') return { stdout: REALISTIC_CLAUDE_HELP, stderr: '', code: 0 }
          if (args[0] === 'auth' && args[1] === 'status') {
            return { stdout: JSON.stringify({ loggedIn: true, email: 'dir@atlas.studio' }), stderr: '', code: 0 }
          }
          return { stdout: '', stderr: '', code: 0 }
        },
      })
      await claudeService.healthCheck({ probeApiModels: false })

      const cacheFile = path.join(tempRoot, 'agent-cache.json')
      const catalog = new AgentModelCatalog(
        {
          codex: fakeOtherProvider('codex', 'gpt-5.4'),
          antigravity: fakeOtherProvider('antigravity', 'gemini-3-pro'),
          claude: new ClaudeModelProvider(claudeService),
        },
        new AgentModelCache(cacheFile),
      )

      const bundle = await catalog.getAll()
      expect(bundle.codex.models.map((m: AgentModelInfo) => m.id)).toEqual(['gpt-5.4'])
      expect(bundle.antigravity.models.map((m: AgentModelInfo) => m.id)).toEqual(['gemini-3-pro'])
      expect(bundle.claude?.models.map((m: AgentModelInfo) => m.id)).toEqual(
        expect.arrayContaining(['opus', 'sonnet', 'haiku', 'fable']),
      )
      expect(bundle.claude?.supportsReasoningEffort).toBe(true)
      expect(bundle.claude?.reasoningEfforts.map((e) => e.id)).toEqual([
        'low',
        'medium',
        'high',
        'xhigh',
        'max',
      ])

      const updatedModel = await catalog.setDefaultModel('claude', 'sonnet')
      expect(updatedModel.currentModel).toBe('sonnet')
      expect(settingsRepository.get().defaultClaudeModel).toBe('sonnet')

      const updatedEffort = await catalog.setReasoningEffort('claude', 'max')
      expect(updatedEffort.currentReasoningEffort).toBe('max')
      expect(settingsRepository.get().defaultClaudeEffort).toBe('max')
    })
  })

  describe('Seleção independente de Diretor de Edição e bloqueio de troca silenciosa', () => {
    it('bloqueia troca silenciosa quando o diretor selecionado está offline, mesmo com outro provedor pronto', () => {
      const blocked = resolveEditingDirectorSelection({
        selectedProvider: 'claude',
        autonomyMode: 'autonomous_direction',
        readiness: {
          claude: { ready: false, detail: 'Claude Code CLI sem login.' },
          codex: { ready: true, detail: 'Codex pronto.' },
          antigravity: { ready: true, detail: 'Antigravity pronto.' },
        },
      })
      expect(blocked.ready).toBe(false)
      expect(blocked.effectiveProvider).toBeNull()
      expect(blocked.silentSwitchBlocked).toBe(true)

      const readyClaude = resolveEditingDirectorSelection({
        selectedProvider: 'claude',
        autonomyMode: 'full_creative_director',
        readiness: {
          claude: { ready: true, detail: 'Claude pronto.' },
          codex: { ready: false, detail: 'Codex offline.' },
          antigravity: { ready: false, detail: 'Antigravity offline.' },
        },
      })
      expect(readyClaude.ready).toBe(true)
      expect(readyClaude.effectiveProvider).toBe('claude')
      expect(readyClaude.silentSwitchBlocked).toBe(false)

      const manual = resolveEditingDirectorSelection({
        selectedProvider: 'manual',
        autonomyMode: 'manual',
        readiness: {
          claude: { ready: false, detail: 'Offline' },
          codex: { ready: false, detail: 'Offline' },
          antigravity: { ready: false, detail: 'Offline' },
        },
      })
      expect(manual.ready).toBe(true)
      expect(manual.effectiveProvider).toBe('manual')
      expect(manual.silentSwitchBlocked).toBe(false)
    })

    it('persiste diretor de edição independente por produção no AiStudioProductionOrchestrator', async () => {
      const orchestrator = new AiStudioProductionOrchestrator()
      const ownerUserId = 'test-owner-claude'
      const created = await orchestrator.createProductionRun({
        ownerUserId,
        projectName: 'Clipe Diretor Claude',
        projectFolderPath: path.join(tempRoot, 'proj-claude'),
        productionConfig: {
          editingDirectorProvider: 'claude',
          editingDirectorAutonomyMode: 'autonomous_direction',
        },
      })

      expect(created.editingDirectorProvider).toBe('claude')
      expect(created.editingDirectorAutonomyMode).toBe('autonomous_direction')

      // Verifica resolução explícita sem troca silenciosa
      const resolvedOffline = orchestrator.resolveProductionEditingDirector(
        created.run.id,
        ownerUserId,
        {
          claude: { ready: false, detail: 'Claude offline' },
          codex: { ready: true, detail: 'Codex pronto' },
          antigravity: { ready: true, detail: 'Antigravity pronto' },
        },
      )
      expect(resolvedOffline.silentSwitchBlocked).toBe(true)
      expect(resolvedOffline.effectiveProvider).toBeNull()

      // Usuário altera explicitamente para manual via updateRunSettings
      const updated = orchestrator.updateRunSettings(created.run.id, ownerUserId, {
        editingDirectorProvider: 'manual',
        editingDirectorAutonomyMode: 'manual',
      })
      expect(updated.editingDirectorProvider).toBe('manual')
      expect(updated.editingDirectorAutonomyMode).toBe('manual')

      const resolvedManual = orchestrator.resolveProductionEditingDirector(
        created.run.id,
        ownerUserId,
        {
          claude: { ready: false, detail: 'Claude offline' },
          codex: { ready: false, detail: 'Codex offline' },
          antigravity: { ready: false, detail: 'Antigravity offline' },
        },
      )
      expect(resolvedManual.ready).toBe(true)
      expect(resolvedManual.effectiveProvider).toBe('manual')
      expect(CLAUDE_AGENT_SDK_COMPLIANCE.consumerOAuthAllowed).toBe(false)
    })
  })
})
