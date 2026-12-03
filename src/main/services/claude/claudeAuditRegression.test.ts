import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

const loggerSpies = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}))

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
  logger: loggerSpies,
}))

import {
  buildClaudeCliAliasCatalog,
  classifyClaudeCostReporting,
  parseClaudeCliExecutionJson,
  resolveClaudeModelReference,
  sanitizeClaudeDiagnosticText,
} from '../../../shared/agents/claude'
import { parseClaudeCliCapabilities } from '../../../shared/agents/capabilities'
import { resolveConfiguredModelAvailability } from '../../../shared/agents/resolveRunConfig'
import type { AgentModelProvider } from '../agents/AgentModelProvider'
import { AgentModelCache } from '../agents/AgentModelCache'
import { AgentModelCatalog } from '../agents/AgentModelCatalog'
import { ClaudeModelProvider } from '../agents/ClaudeModelProvider'
import { settingsRepository } from '../../repositories/settingsRepository'
import {
  buildCleanClaudeCliEnv,
  buildClaudeBinaryCandidates,
  classifyClaudeMcpServerState,
  ClaudeService,
  defaultLocateClaudeBinary,
  defaultResolveAtlasMcpBundlePath,
  detectExternalClaudeProviders,
  normalizeClaudePathInput,
  parseClaudeAuthStatusOutput,
  parseClaudeMcpListOutput,
  parseClaudeVersionOutput,
  type ClaudeCliProbeResult,
} from './ClaudeService'
import { ClaudeSecretStore, type ClaudeSecretCodec } from './claudeSecretStore'

const REAL_CLAUDE_2_1_334_VERSION = '2.1.334 (Claude Code)\n'

const REAL_CLAUDE_2_1_334_AUTH_PRO = JSON.stringify({
  loggedIn: true,
  authMethod: 'claude.ai',
  apiProvider: 'firstParty',
  analyticsDisabled: false,
  projectsDirectory: 'C:\\Users\\Mathias e Josi\\.claude\\projects',
  configDirectory: 'C:\\Users\\Mathias e Josi\\.claude',
  loginExpiresAt: '2026-12-30T22:00:59.003Z',
  consoleProfileSignInOffered: true,
  email: 'usuario.teste@example.com',
  orgId: '1bdb324e-9afd-412c-baaa-e1b3df33ce2d',
  orgName: "usuario.teste@example.com's Organization",
  subscriptionType: 'pro',
  storedClaudeAiLogin: true,
  planTier: 'pro',
  storedLoginOrganizationUuid: '1bdb324e-9afd-412c-baaa-e1b3df33ce2d',
})

const REAL_CLAUDE_2_1_334_MCP_LIST = [
  'Checking MCP server health…',
  '',
  'claude.ai Claude Docs: https://api.anthropic.com/v1/pages/mcp - √ Connected',
  'claude.ai vidIQ for Claude: https://mcp.vidiq.com/mcp - ! Needs authentication',
  'claude.ai Google Drive: https://drivemcp.googleapis.com/mcp/v1 - √ Connected',
].join('\n')

const REAL_CLAUDE_2_1_334_HELP = `
Usage: claude [options] [command] [prompt]

Options:
  --add-dir <directories...>            More directories Claude can access
  --allowedTools, --allowed-tools <tools...>
  --bare                                Minimal mode
  --disallowedTools, --disallowed-tools <tools...>
  --effort <level>                      Effort level for the current session
                                        (low, medium, high, xhigh, max)
  --json-schema <schema>                JSON Schema for structured output validation
  --max-budget-usd <amount>             Maximum dollar amount to spend on API calls
  --mcp-config <configs...>             Load MCP servers from JSON files or strings
  --model <model>                       Model for the current session. Use an
                                        alias for the latest model (e.g.
                                        'fable', 'opus', or 'sonnet') or a
                                        model's full name.
  --output-format <format>              "text", "json", or "stream-json"
  --strict-mcp-config                   Only use MCP servers from --mcp-config
`

const REAL_CLAUDE_2_1_334_EXEC_JSON = JSON.stringify({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'OK',
  canonicalModel: 'claude-opus-5-5',
  provider: 'firstParty',
  duration_ms: 2589,
  total_cost_usd: 0.101439,
  contextWindow: 1000000,
  maxOutputTokens: 128000,
})

function createMockDpapiCodec(): ClaudeSecretCodec {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`dpapi::${Buffer.from(plain, 'utf8').toString('hex')}`, 'utf8'),
    decryptString: (buf) => {
      const raw = buf.toString('utf8')
      return Buffer.from(raw.slice('dpapi::'.length), 'hex').toString('utf8')
    },
  }
}

function fakeProvider(id: 'codex' | 'antigravity'): AgentModelProvider {
  return {
    id,
    getStatus: async () => ({ version: '1.0.0', connected: true }),
    getVersion: async () => '1.0.0',
    getAuthFingerprint: async () => `${id}:ok`,
    getCurrentModel: async () => `${id}-model`,
    listModels: async () => ({ models: [{ id: `${id}-model`, label: id }], source: 'cli', error: null }),
    setDefaultModel: async () => undefined,
    listReasoningEfforts: async () => [],
    getCurrentReasoningEffort: async () => null,
    setReasoningEffort: async () => undefined,
  }
}

describe('Auditoria e Regressão Definitiva — Integração Claude (AI Film Director)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-claude-audit-'))
    activeDb = await createIsolatedTestDb()
    loggerSpies.info.mockClear()
    loggerSpies.warn.mockClear()
    loggerSpies.error.mockClear()
    loggerSpies.debug.mockClear()
  })

  afterEach(() => {
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  describe('1. Regressão ESM e Caminhos Windows com Espaços', () => {
    it('nunca usa __dirname em ClaudeService.ts e resolve bundle MCP sem lançar ReferenceError em ESM', () => {
      const sourcePath = path.resolve(
        process.cwd(),
        'src',
        'main',
        'services',
        'claude',
        'ClaudeService.ts',
      )
      const src = fs.readFileSync(sourcePath, 'utf8')
      // Ignora comentários que explicam a proibição de __dirname
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      expect(codeOnly).not.toMatch(/\b__dirname\b/)
      expect(() => defaultResolveAtlasMcpBundlePath()).not.toThrow()
    })

    it('localiza executável Windows em caminhos contendo espaços, aspas e diretórios com espaços', () => {
      const spacedUserDir = path.join(tempRoot, 'Users', 'Mathias e Josi')
      const spacedBinDir = path.join(spacedUserDir, '.local', 'bin')
      fs.mkdirSync(spacedBinDir, { recursive: true })
      const fakeExe = path.join(spacedBinDir, 'claude.exe')
      fs.writeFileSync(fakeExe, 'MZ', 'utf8')

      // 1. Caminho direto com espaços
      expect(defaultLocateClaudeBinary(fakeExe, {})).toBe(fakeExe)

      // 2. Caminho colado com aspas externas
      expect(normalizeClaudePathInput(`"${fakeExe}"`, {})).toBe(fakeExe)
      expect(defaultLocateClaudeBinary(`"${fakeExe}"`, {})).toBe(fakeExe)

      // 3. Pasta com espaços (não retorna o diretório; resolve claude.exe dentro dele)
      expect(defaultLocateClaudeBinary(spacedBinDir, {})).toBe(fakeExe)

      // 4. Descoberta automática via USERPROFILE com espaços e variável %USERPROFILE%
      expect(
        defaultLocateClaudeBinary('%USERPROFILE%\\.local\\bin\\claude.exe', {
          USERPROFILE: spacedUserDir,
        }),
      ).toBe(fakeExe)

      // 5. PATH contendo diretório com espaços entre aspas
      const candidates = buildClaudeBinaryCandidates(
        null,
        { USERPROFILE: spacedUserDir, PATH: `"${spacedBinDir}"` },
        'win32',
      )
      expect(candidates).toContain(fakeExe)

      // 6. Isolamento case-insensitive de ANTHROPIC_API_KEY preservando USERPROFILE/APPDATA com espaços
      const cleanEnv = buildCleanClaudeCliEnv(
        {
          USERPROFILE: spacedUserDir,
          APPDATA: path.join(spacedUserDir, 'AppData', 'Roaming'),
          Path: 'C:\\Windows\\System32',
          ANTHROPIC_API_KEY: 'sk-ant-api03-should-be-removed-123456',
          anthropic_api_key: 'sk-ant-api03-lower-removed-123456',
        },
        { stripAnthropicApiKey: true, binaryPath: fakeExe },
      )
      expect(cleanEnv.USERPROFILE).toBe(spacedUserDir)
      expect(cleanEnv.ANTHROPIC_API_KEY).toBeUndefined()
      expect(cleanEnv.anthropic_api_key).toBeUndefined()
      expect(String(cleanEnv.Path)).toContain(spacedBinDir)
    })
  })

  describe('2. Respostas reais da versão 2.1.334, Claude Pro, MCP e ausência de API Key', () => {
    it('reconhece 2.1.334, Claude Pro, claude.ai, firstParty, --strict-mcp-config e servidores MCP com espaços sem API Key', async () => {
      const spacedExe = 'C:\\Users\\Mathias e Josi\\.local\\bin\\claude.exe'
      const executedArgs: string[][] = []

      const service = new ClaudeService({
        secretStore: new ClaudeSecretStore(() => createMockDpapiCodec()),
        locateBinary: () => spacedExe,
        hasEnvAnthropicApiKey: () => false,
        runCli: async (bin, args): Promise<ClaudeCliProbeResult> => {
          expect(bin).toBe(spacedExe)
          executedArgs.push(args)
          if (args[0] === '--version') return { code: 0, stdout: REAL_CLAUDE_2_1_334_VERSION, stderr: '' }
          if (args[0] === '--help') return { code: 0, stdout: REAL_CLAUDE_2_1_334_HELP, stderr: '' }
          if (args[0] === 'auth' && args[1] === 'status') {
            return { code: 0, stdout: REAL_CLAUDE_2_1_334_AUTH_PRO, stderr: '' }
          }
          if (args[0] === 'mcp' && args[1] === 'list') {
            return { code: 0, stdout: REAL_CLAUDE_2_1_334_MCP_LIST, stderr: '' }
          }
          return { code: 0, stdout: '', stderr: '' }
        },
      })

      const status = await service.healthCheck({ probeApiModels: true })

      // Versão, CLI, autenticação e assinatura Pro sem nenhuma API Key
      expect(status.connected).toBe(true)
      expect(status.authenticated).toBe(true)
      expect(status.authState).toBe('connected')
      expect(status.activeModality).toBe('claude_cli')
      expect(status.apiConfigured).toBe(false)
      expect(status.cliInstalled).toBe(true)
      expect(status.cliPath).toBe(spacedExe)
      expect(status.cliVersion).toBe('2.1.334')
      expect(status.cliAuth.loggedIn).toBe(true)
      expect(status.cliAuth.authMethod).toBe('claude.ai')
      expect(status.cliAuth.apiProvider).toBe('firstParty')
      expect(status.cliAuth.subscriptionType).toBe('pro')
      expect(status.cliAuth.planTier).toBe('pro')
      expect(status.cliAuth.storedClaudeAiLogin).toBe(true)
      expect(status.cliAuth.parseStatus).toBe('json')

      // MCP 2.1.334 com nomes contendo espaços e flag --strict-mcp-config
      expect(status.mcp.supportsMcpConfig).toBe(true)
      expect(status.mcp.supportsStrictMcpConfig).toBe(true)
      expect(status.mcp.mcpProbeOk).toBe(true)
      expect(status.mcp.configuredServers).toHaveLength(3)
      expect(status.mcp.configuredServers[0]?.name).toBe('claude.ai Claude Docs')
      expect(classifyClaudeMcpServerState(status.mcp.configuredServers[0]!.status)).toBe('connected')
      expect(classifyClaudeMcpServerState(status.mcp.configuredServers[1]!.status)).toBe('needs_auth')

      // Separação explícita: verificação local NUNCA dispara inferência (-p / --print)
      expect(executedArgs.some((a) => a.includes('-p') || a.includes('--print'))).toBe(false)
      expect(status.authorization.authenticationValid).toBe(true)
      expect(status.authorization.atlasExecutionAuthorized).toBe(false)
      expect(status.authorization.requiresExplicitUserAuthorization).toBe(true)
      expect(status.authorization.modalityCategory).toBe('local_user_cli')
      expect(status.complianceMatrix.localUserCli.oauthTokenExtractionForbidden).toBe(true)
      expect(status.complianceMatrix.embeddedApiOrSdk.consumerOAuthAllowed).toBe(false)
      expect(status.complianceMatrix.externalCloudProviders.supported).toEqual(['bedrock', 'vertex', 'foundry'])

      // Catálogo de modelos com alias opus confirmado (jamais marcado como indisponível)
      const catalog = new AgentModelCatalog(
        {
          codex: fakeProvider('codex'),
          antigravity: fakeProvider('antigravity'),
          claude: new ClaudeModelProvider(service),
        },
        new AgentModelCache(path.join(tempRoot, 'cache-pro.json')),
      )
      const snapshot = await catalog.get('claude')
      expect(snapshot.version).toBe('2.1.334')
      expect(snapshot.error).toBeNull()
      expect(snapshot.currentModel).toBe('opus')
      expect(snapshot.configuredModelMissing).toBe(false)
      expect(snapshot.configuredModelStatus).toBe('confirmed')
      expect(snapshot.models.map((m) => m.id)).toEqual(
        expect.arrayContaining(['opus', 'sonnet', 'haiku', 'fable']),
      )
      expect(snapshot.reasoningEfforts.map((e) => e.id)).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    })

    it('interpreta JSON real de execução 2.1.334 (opus -> claude-opus-5-5) e não apresenta total_cost_usd como cobrança efetiva', () => {
      const parsed = parseClaudeCliExecutionJson(REAL_CLAUDE_2_1_334_EXEC_JSON, '', {
        requestedModel: 'opus',
        activeModality: 'claude_cli',
        authMethod: 'claude.ai',
        subscriptionType: 'pro',
        planTier: 'pro',
      })

      expect(parsed.ok).toBe(true)
      expect(parsed.subtype).toBe('success')
      expect(parsed.isError).toBe(false)
      expect(parsed.resultText).toBe('OK')
      expect(parsed.canonicalModel).toBe('claude-opus-5-5')
      expect(parsed.provider).toBe('firstParty')
      expect(parsed.durationMs).toBe(2589)
      expect(parsed.contextWindow).toBe(1000000)
      expect(parsed.maxOutputTokens).toBe(128000)

      // total_cost_usd é estimativa equivalente de API, jamais cobrança financeira direta na assinatura Pro
      expect(parsed.costReporting.estimatedApiEquivalentUsd).toBeCloseTo(0.101439, 6)
      expect(parsed.costReporting.billingKind).toBe('subscription_included_estimate')
      expect(parsed.costReporting.isDirectFinancialCharge).toBe(false)
      expect(parsed.costReporting.displayNote).toContain('não representa cobrança financeira avulsa')

      // Mesmo no modo API, é estimativa client-side e não fatura efetiva
      const apiCost = classifyClaudeCostReporting(0.101439, { activeModality: 'anthropic_api' })
      expect(apiCost.billingKind).toBe('api_direct_estimate')
      expect(apiCost.isDirectFinancialCharge).toBe(false)

      // Sem observação prévia, o catálogo CLI não inventa canonicalId nem contextWindow
      const beforeObservation = buildClaudeCliAliasCatalog(['fable', 'opus', 'sonnet'])
      const opusBefore = beforeObservation.find((m) => m.id === 'opus')
      expect(opusBefore?.canonicalId).toBeUndefined()
      expect(opusBefore?.contextWindow).toBeUndefined()

      // Após registrar uma resolução oficialmente observada, expõe canonicalId e limites reais
      const service = new ClaudeService({ locateBinary: () => null })
      service.recordObservedModelResolution('opus', parsed)
      const afterObservation = service.getCliAliasModels()
      const opusAfter = afterObservation.find((m) => m.id === 'opus')
      expect(opusAfter?.canonicalId).toBe('claude-opus-5-5')
      expect(opusAfter?.contextWindow).toBe(1000000)
      expect(opusAfter?.maxOutputTokens).toBe(128000)
    })

    it('resolve alias opus contra identificador canônico na API e distingue confirmado, desconhecido e indisponível', () => {
      const apiModels = [
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', availability: 'confirmed' as const, canonicalId: 'claude-opus-5-5' },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', availability: 'confirmed' as const, canonicalId: 'claude-sonnet-5-5' },
      ]

      // 1. Alias `opus` confirmado contra `claude-opus-5-5` da API oficial
      const aliasMatched = resolveClaudeModelReference({
        requestedModel: 'opus',
        availableModels: apiModels,
        source: 'api',
        discoveryStatus: 'complete',
      })
      expect(aliasMatched.status).toBe('confirmed')
      expect(aliasMatched.canonicalId).toBe('claude-opus-5-5')

      // 2. Modelo ausente em lista autoritativa completa da API -> efetivamente indisponível
      const removed = resolveClaudeModelReference({
        requestedModel: 'claude-2.0-deprecated',
        availableModels: apiModels,
        source: 'api',
        discoveryStatus: 'complete',
      })
      expect(removed.status).toBe('unavailable')

      // 3. Falha na descoberta (lista vazia) -> desconhecido, NUNCA indisponível
      const failedDiscovery = resolveClaudeModelReference({
        requestedModel: 'opus',
        availableModels: [],
        source: 'none',
        discoveryStatus: 'failed',
      })
      expect(failedDiscovery.status).toBe('unknown')

      // 4. ID canônico explícito no modo CLI (sem endpoint de listagem) -> desconhecido (preservado)
      const explicitInCli = resolveClaudeModelReference({
        requestedModel: 'claude-opus-5-5',
        availableModels: buildClaudeCliAliasCatalog(['opus', 'sonnet']),
        source: 'catalog',
        discoveryStatus: 'complete',
      })
      expect(explicitInCli.status).toBe('unknown')
      expect(explicitInCli.canonicalId).toBe('claude-opus-5-5')

      // 5. Helper genérico nunca marca missing quando discoveryStatus === 'failed'
      const genericFailed = resolveConfiguredModelAvailability({
        currentModel: 'opus',
        models: [],
        discoveryStatus: 'failed',
        isExhaustiveCatalog: true,
      })
      expect(genericFailed.status).toBe('unknown')
      expect(genericFailed.missing).toBe(false)
    })
  })

  describe('3. Falha parcial, timeout, erros de processo/IPC e respostas inválidas', () => {
    it('falha/timeout parcial em `mcp list` e `--help` não invalida provedor nem marca opus como indisponível', async () => {
      const service = new ClaudeService({
        secretStore: new ClaudeSecretStore(() => createMockDpapiCodec()),
        locateBinary: () => 'C:\\Users\\Mathias e Josi\\.local\\bin\\claude.exe',
        hasEnvAnthropicApiKey: () => false,
        runCli: async (_bin, args): Promise<ClaudeCliProbeResult> => {
          if (args[0] === '--version') return { code: 0, stdout: REAL_CLAUDE_2_1_334_VERSION, stderr: '' }
          if (args[0] === '--help') return { code: 1, stdout: '', stderr: 'timeout', timedOut: true }
          if (args[0] === 'auth' && args[1] === 'status') {
            return { code: 0, stdout: REAL_CLAUDE_2_1_334_AUTH_PRO, stderr: '' }
          }
          if (args[0] === 'mcp' && args[1] === 'list') {
            return { code: 1, stdout: '', stderr: 'Timeout após 15s', timedOut: true }
          }
          return { code: 0, stdout: '', stderr: '' }
        },
      })

      const status = await service.healthCheck({ probeApiModels: false })
      expect(status.connected).toBe(true)
      expect(status.authState).toBe('connected')
      expect(status.cliVersion).toBe('2.1.334')
      expect(status.mcp.mcpProbeOk).toBe(false)
      expect(status.mcp.mcpProbeWarning).toContain('Tempo limite')
      // Não inventa níveis de esforço quando `--help` falhou
      expect(status.reasoningEfforts).toEqual([])

      const catalog = new AgentModelCatalog(
        {
          codex: fakeProvider('codex'),
          antigravity: fakeProvider('antigravity'),
          claude: new ClaudeModelProvider(service),
        },
        new AgentModelCache(path.join(tempRoot, 'cache-partial.json')),
      )
      const snapshot = await catalog.get('claude')
      expect(snapshot.discoveryStatus).toBe('partial')
      expect(snapshot.configuredModelMissing).toBe(false)
      expect(snapshot.configuredModelStatus).toBe('confirmed')
      expect(snapshot.models.some((m) => m.id === 'opus')).toBe(true)
    })

    it('timeout em `claude auth status` reporta erro específico (nunca sem login nem loading infinito)', async () => {
      const service = new ClaudeService({
        secretStore: new ClaudeSecretStore(() => createMockDpapiCodec()),
        locateBinary: () => 'C:\\Users\\Mathias e Josi\\.local\\bin\\claude.exe',
        hasEnvAnthropicApiKey: () => false,
        runCli: async (_bin, args): Promise<ClaudeCliProbeResult> => {
          if (args[0] === '--version') return { code: 0, stdout: REAL_CLAUDE_2_1_334_VERSION, stderr: '' }
          if (args[0] === '--help') return { code: 0, stdout: REAL_CLAUDE_2_1_334_HELP, stderr: '' }
          if (args[0] === 'auth' && args[1] === 'status') {
            return { code: 1, stdout: '', stderr: 'timed out', timedOut: true }
          }
          return { code: 0, stdout: '', stderr: '' }
        },
      })

      const status = await service.healthCheck({ probeApiModels: false })
      expect(status.connected).toBe(false)
      expect(status.authState).toBe('error')
      expect(status.diagnosticError).toContain('Tempo limite')
      expect(status.cliVersion).toBe('2.1.334')
    })

    it('trata respostas JSON inválidas de `auth status`, `GET /v1/models` e `claude -p --output-format json`', async () => {
      const badAuth = parseClaudeAuthStatusOutput('{not-valid-json', '', false, 0)
      expect(badAuth.loggedIn).toBe(false)
      expect(badAuth.parseStatus).toBe('invalid_json')

      const badExec = parseClaudeCliExecutionJson('plain non-json text with sk-ant-api03-leak1234567890')
      expect(badExec.ok).toBe(false)
      expect(badExec.parseError).toContain('[REDACTED]')
      expect(badExec.parseError).not.toContain('sk-ant-api03-leak1234567890')
      expect(badExec.costReporting.isDirectFinancialCharge).toBe(false)

      const cliInvalidJsonService = new ClaudeService({
        secretStore: new ClaudeSecretStore(() => createMockDpapiCodec()),
        locateBinary: () => 'C:\\Users\\Mathias e Josi\\.local\\bin\\claude.exe',
        hasEnvAnthropicApiKey: () => false,
        runCli: async (_bin, args): Promise<ClaudeCliProbeResult> => {
          if (args[0] === '--version') return { code: 0, stdout: REAL_CLAUDE_2_1_334_VERSION, stderr: '' }
          if (args[0] === '--help') return { code: 0, stdout: REAL_CLAUDE_2_1_334_HELP, stderr: '' }
          if (args[0] === 'auth' && args[1] === 'status') {
            return { code: 0, stdout: '{corrupted-json', stderr: '' }
          }
          return { code: 0, stdout: '', stderr: '' }
        },
      })
      const invalidStatus = await cliInvalidJsonService.healthCheck({ probeApiModels: false })
      expect(invalidStatus.authState).toBe('error')
      expect(invalidStatus.diagnosticError).toContain('JSON')

      // API retornando corpo JSON inválido em modo API explícito
      const secretStore = new ClaudeSecretStore(() => createMockDpapiCodec())
      secretStore.saveApiKey('sk-ant-api03-testvalidformat1234567890')
      settingsRepository.update({ claudeIntegrationMode: 'anthropic_api' })
      const badApiService = new ClaudeService({
        secretStore,
        locateBinary: () => null,
        fetchImpl: (async () => new Response('<html>bad gateway</html>', { status: 200 })) as unknown as typeof fetch,
      })
      const apiModelsRes = await badApiService.fetchApiModels()
      expect(apiModelsRes.ok).toBe(false)
      expect(apiModelsRes.error).toContain('JSON inválido')
    })

    it('erros inesperados no provider/IPC nunca marcam modelo configurado como indisponível nem deixam authState preso em initializing', async () => {
      // Erro inesperado dentro de healthCheck (ex.: locateBinary lança exceção)
      const crashingService = new ClaudeService({
        locateBinary: () => {
          throw new Error('EACCES: permission denied on sk-ant-api03-secretkey999999')
        },
      })
      const recovered = await crashingService.healthCheck()
      expect(recovered.authState).toBe('error')
      expect(recovered.connected).toBe(false)
      expect(recovered.diagnosticError).toContain('[REDACTED]')
      expect(recovered.diagnosticError).not.toContain('sk-ant-api03-secretkey999999')

      // Erro inesperado em listModels() capturado pelo AgentModelCatalog
      const failingProvider: AgentModelProvider = {
        id: 'claude',
        getStatus: async () => ({ version: null, connected: false }),
        getVersion: async () => null,
        getAuthFingerprint: async () => 'err',
        getCurrentModel: async () => 'opus',
        listModels: async () => {
          throw new Error('Falha IPC simulada no canal claude:healthCheck')
        },
        setDefaultModel: async () => undefined,
        listReasoningEfforts: async () => [],
        getCurrentReasoningEffort: async () => 'high',
        setReasoningEffort: async () => undefined,
      }
      const catalog = new AgentModelCatalog(
        {
          codex: fakeProvider('codex'),
          antigravity: fakeProvider('antigravity'),
          claude: failingProvider,
        },
        new AgentModelCache(path.join(tempRoot, 'cache-ipc-err.json')),
      )
      const snap = await catalog.get('claude')
      expect(snap.discoveryStatus).toBe('failed')
      expect(snap.configuredModelStatus).toBe('unknown')
      expect(snap.configuredModelMissing).toBe(false)
      expect(snap.error).toContain('Falha IPC simulada')
    })
  })

  describe('4. Bloqueio de fallback pago não autorizado, conformidade (A/B/C) e sanitização de logs', () => {
    it('bloqueia fallback silencioso para Anthropic API paga quando CLI está instalado e sem login ou falha no modo auto', async () => {
      const secretStore = new ClaudeSecretStore(() => createMockDpapiCodec())
      secretStore.saveApiKey('sk-ant-api03-savedpaidkey1234567890abcd')
      settingsRepository.update({ claudeIntegrationMode: 'auto' })

      const mockFetch = vi.fn()
      const service = new ClaudeService({
        secretStore,
        locateBinary: () => 'C:\\Users\\Mathias e Josi\\.local\\bin\\claude.exe',
        hasEnvAnthropicApiKey: () => false,
        fetchImpl: mockFetch as unknown as typeof fetch,
        runCli: async (_bin, args): Promise<ClaudeCliProbeResult> => {
          if (args[0] === '--version') return { code: 0, stdout: REAL_CLAUDE_2_1_334_VERSION, stderr: '' }
          if (args[0] === '--help') return { code: 0, stdout: REAL_CLAUDE_2_1_334_HELP, stderr: '' }
          if (args[0] === 'auth' && args[1] === 'status') {
            return {
              code: 0,
              stdout: JSON.stringify({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' }),
              stderr: '',
            }
          }
          return { code: 0, stdout: '', stderr: '' }
        },
      })

      const status = await service.healthCheck({ probeApiModels: true })
      expect(status.connected).toBe(false)
      expect(status.activeModality).toBe('none')
      expect(status.authState).toBe('not_authenticated')
      expect(status.authorization.paidApiFallbackBlocked).toBe(true)
      expect(status.message).toContain('fallback silencioso')
      // Nenhuma chamada HTTP à API paga foi executada automaticamente
      expect(mockFetch).not.toHaveBeenCalled()

      // Somente quando o usuário seleciona explicitamente `anthropic_api` é que a API oficial é consultada
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      const apiStatus = await service.setIntegrationMode('anthropic_api')
      expect(apiStatus.connected).toBe(true)
      expect(apiStatus.activeModality).toBe('anthropic_api')
      expect(apiStatus.authorization.modalityCategory).toBe('embedded_api_or_sdk')
      expect(apiStatus.authorization.paidApiFallbackBlocked).toBe(false)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('detecta provedores externos suportados (Bedrock, Vertex, Foundry) sem ler credenciais', () => {
      expect(detectExternalClaudeProviders({ CLAUDE_CODE_USE_BEDROCK: '1' })).toEqual({
        bedrockConfigured: true,
        vertexConfigured: false,
        foundryConfigured: false,
        detectedProvider: 'bedrock',
      })
      expect(detectExternalClaudeProviders({}, 'vertex').detectedProvider).toBe('vertex')
      expect(detectExternalClaudeProviders({ CLAUDE_CODE_USE_FOUNDRY: 'true' }).detectedProvider).toBe('foundry')
      expect(detectExternalClaudeProviders({}, 'firstParty').detectedProvider).toBeNull()
    })

    it('sanitiza logs, mensagens e fingerprint removendo e-mails, orgId, API keys e tokens OAuth/Bearer', async () => {
      const sanitized = sanitizeClaudeDiagnosticText(
        'Error for usuario.teste@example.com with Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456 and sk-ant-api03-secret999999999999 "orgId":"1bdb324e-9afd-412c-baaa-e1b3df33ce2d"',
      )
      expect(sanitized).not.toContain('usuario.teste@example.com')
      expect(sanitized).not.toContain('sk-ant-api03-secret999999999999')
      expect(sanitized).not.toContain('eyJhbGciOiJIUzI1NiJ9')
      expect(sanitized).not.toContain('1bdb324e-9afd-412c-baaa-e1b3df33ce2d')

      const service = new ClaudeService({
        secretStore: new ClaudeSecretStore(() => createMockDpapiCodec()),
        locateBinary: () => 'C:\\Users\\Mathias e Josi\\.local\\bin\\claude.exe',
        hasEnvAnthropicApiKey: () => false,
        runCli: async (_bin, args): Promise<ClaudeCliProbeResult> => {
          if (args[0] === '--version') return { code: 0, stdout: REAL_CLAUDE_2_1_334_VERSION, stderr: '' }
          if (args[0] === '--help') return { code: 0, stdout: REAL_CLAUDE_2_1_334_HELP, stderr: '' }
          if (args[0] === 'auth' && args[1] === 'status') {
            return { code: 0, stdout: REAL_CLAUDE_2_1_334_AUTH_PRO, stderr: '' }
          }
          if (args[0] === 'mcp' && args[1] === 'list') {
            return { code: 0, stdout: REAL_CLAUDE_2_1_334_MCP_LIST, stderr: '' }
          }
          return { code: 0, stdout: '', stderr: '' }
        },
      })

      const status = await service.healthCheck({ probeApiModels: false })
      const fingerprint = service.getAuthFingerprint()

      // Nenhum dado pessoal (e-mail, orgId, orgName) em message, fingerprint ou logs
      expect(status.message).not.toContain('usuario.teste@example.com')
      expect(status.message).not.toContain('1bdb324e-9afd-412c-baaa-e1b3df33ce2d')
      expect(fingerprint).not.toContain('usuario.teste@example.com')
      const loggedPayload = JSON.stringify(loggerSpies.info.mock.calls)
      expect(loggedPayload).not.toContain('usuario.teste@example.com')
      expect(loggedPayload).not.toContain('1bdb324e-9afd-412c-baaa-e1b3df33ce2d')

      // Verifica também parsers isolados da versão 2.1.334
      expect(parseClaudeVersionOutput(REAL_CLAUDE_2_1_334_VERSION)).toBe('2.1.334')
      const caps = parseClaudeCliCapabilities(REAL_CLAUDE_2_1_334_HELP)
      expect(caps.strictMcpConfig).toBe(true)
      expect(parseClaudeMcpListOutput(REAL_CLAUDE_2_1_334_MCP_LIST)).toHaveLength(3)
    })
  })
})
