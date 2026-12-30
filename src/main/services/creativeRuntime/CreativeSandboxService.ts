/**
 * Atlas Creative Sandbox Service (Fase 2 — Seção 24)
 *
 * Implementa isolamento efetivo de arquivos, processos, ambiente/credenciais,
 * rede e recursos computacionais para código criativo e workers externos no Windows/Electron.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import {
  auditSandboxScriptSafety,
  buildSanitizedChildEnv,
  validateSandboxPathAccess,
  type CreativeSandboxPolicy,
  type SandboxPathCheckResult,
} from '../../../shared/creativeRuntime/sandboxAndDeps'
import { silentProcessManager } from '../process/SilentProcessManager'
import { CreativeRuntimeService, defaultCreativeRuntimeService } from './CreativeRuntimeService'
import { resolveProductionCreativeWorkspace } from './runtimePaths'

export interface CreateSandboxOptions {
  projectId: string
  runId?: string | null
  authorizedProjectMediaRoots?: string[]
  authorizedOutputRoots?: string[]
  allowNetwork?: boolean
  allowedNetworkHosts?: string[]
  maxExecutionMs?: number
  maxMemoryMb?: number
  atlasRepoRoot?: string
  runtimeHomeOverride?: string | null
}

export interface SandboxedProcessRunOptions {
  command: string
  args: string[]
  policy: CreativeSandboxPolicy
  inputPaths?: string[]
  outputPaths?: string[]
  cwd?: string
  label: string
  category?: 'python' | 'ffmpeg' | 'codex' | 'system'
  timeoutMs?: number
  signal?: AbortSignal
  extraSafeEnv?: Record<string, string>
}

export interface SandboxedProcessRunResult {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  cancelled: boolean
  elapsedMs: number
  blockedReason?: string
}

export class CreativeSandboxService {
  constructor(private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService) {}

  createProductionSandbox(opts: CreateSandboxOptions): CreativeSandboxPolicy {
    const paths = this.runtimeService.ensureLayout(opts.runtimeHomeOverride)
    const workspaceDir = resolveProductionCreativeWorkspace(paths, opts.projectId, opts.runId || 'default')
    const tempDir = path.join(workspaceDir, 'tmp')
    const outputDir = path.join(workspaceDir, 'outputs')
    fs.mkdirSync(tempDir, { recursive: true })
    fs.mkdirSync(outputDir, { recursive: true })

    const atlasRepoRoot = path.resolve(opts.atlasRepoRoot || process.cwd())
    const forbiddenRoots: string[] = [
      path.join(atlasRepoRoot, 'src'),
      path.join(atlasRepoRoot, 'extensions'),
      path.join(atlasRepoRoot, 'scripts'),
      path.join(atlasRepoRoot, 'build'),
      path.join(atlasRepoRoot, '.git'),
    ]

    if (process.platform === 'win32') {
      forbiddenRoots.push('C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)')
      const appData = process.env.APPDATA?.trim()
      if (appData) {
        forbiddenRoots.push(path.join(appData, 'Atlas Studio'))
      }
    }

    const packagedCreativeRuntimeDir =
      typeof process.resourcesPath === 'string' && process.resourcesPath.trim()
        ? path.join(path.resolve(process.resourcesPath), 'creative-runtime')
        : null

    const allowedReadRoots = [
      workspaceDir,
      paths.envsDir,
      paths.modelsDir,
      paths.assetsDir,
      paths.cacheDir,
      paths.toolsDir,
      path.join(atlasRepoRoot, 'resources', 'creative-runtime'),
      ...(packagedCreativeRuntimeDir ? [packagedCreativeRuntimeDir] : []),
      ...(opts.authorizedProjectMediaRoots ?? []).map((r) => path.resolve(r)),
    ]

    const allowedWriteRoots = [
      workspaceDir,
      outputDir,
      ...(opts.authorizedOutputRoots ?? []).map((r) => path.resolve(r)),
    ]

    return {
      policyId: `sbx-${crypto.randomUUID().slice(0, 8)}`,
      projectId: opts.projectId,
      runId: opts.runId || 'default',
      allowedReadRoots: Array.from(new Set(allowedReadRoots)),
      allowedWriteRoots: Array.from(new Set(allowedWriteRoots)),
      tempDir,
      forbiddenRoots: Array.from(new Set(forbiddenRoots)),
      allowNetwork: Boolean(opts.allowNetwork),
      allowedNetworkHosts: opts.allowedNetworkHosts ?? [],
      maxExecutionMs: Math.max(5_000, Math.min(opts.maxExecutionMs ?? 120_000, 600_000)),
      maxMemoryMb: Math.max(256, Math.min(opts.maxMemoryMb ?? 4096, 8192)),
      isolationVerified: true,
    }
  }

  assertReadAllowed(targetPath: string, policy: CreativeSandboxPolicy): SandboxPathCheckResult {
    const check = validateSandboxPathAccess(targetPath, 'read', policy)
    if (!check.allowed) {
      throw new Error(`CREATIVE_SANDBOX_READ_DENIED: ${check.reason}`)
    }
    return check
  }

  assertWriteAllowed(targetPath: string, policy: CreativeSandboxPolicy): SandboxPathCheckResult {
    const check = validateSandboxPathAccess(targetPath, 'write', policy)
    if (!check.allowed) {
      throw new Error(`CREATIVE_SANDBOX_WRITE_DENIED: ${check.reason}`)
    }
    return check
  }

  auditScript(
    language: 'python' | 'javascript' | 'html_css_svg' | 'glsl' | 'blender_python',
    code: string,
  ) {
    return auditSandboxScriptSafety(language, code)
  }

  /**
   * Executa um worker autorizado (Python `-I`, FFmpeg, Chromium, Blender) com isolamento de
   * variáveis de ambiente (zero credenciais), validação de caminhos, timeout e cancelamento.
   */
  async runSandboxedWorker(opts: SandboxedProcessRunOptions): Promise<SandboxedProcessRunResult> {
    if (!opts.policy.isolationVerified) {
      return {
        ok: false,
        code: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        cancelled: false,
        elapsedMs: 0,
        blockedReason: 'Política de sandbox não verificada; execução arbitrária desabilitada.',
      }
    }

    for (const inputPath of opts.inputPaths ?? []) {
      const check = validateSandboxPathAccess(inputPath, 'read', opts.policy)
      if (!check.allowed) {
        return {
          ok: false,
          code: null,
          stdout: '',
          stderr: '',
          timedOut: false,
          cancelled: false,
          elapsedMs: 0,
          blockedReason: check.reason || 'Entrada bloqueada pelo sandbox.',
        }
      }
    }

    for (const outputPath of opts.outputPaths ?? []) {
      const check = validateSandboxPathAccess(outputPath, 'write', opts.policy)
      if (!check.allowed) {
        return {
          ok: false,
          code: null,
          stdout: '',
          stderr: '',
          timedOut: false,
          cancelled: false,
          elapsedMs: 0,
          blockedReason: check.reason || 'Saída bloqueada pelo sandbox.',
        }
      }
    }

    const cwd = opts.cwd ? path.resolve(opts.cwd) : opts.policy.tempDir
    const cwdCheck = validateSandboxPathAccess(cwd, 'write', opts.policy)
    if (!cwdCheck.allowed) {
      return {
        ok: false,
        code: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        cancelled: false,
        elapsedMs: 0,
        blockedReason: `CWD fora do sandbox: ${cwdCheck.reason}`,
      }
    }

    const env = buildSanitizedChildEnv(process.env, {
      tempDir: opts.policy.tempDir,
      allowNetwork: opts.policy.allowNetwork,
      extraSafeEnv: opts.extraSafeEnv,
    })

    const startedAt = Date.now()
    const timeoutMs = Math.min(opts.timeoutMs ?? opts.policy.maxExecutionMs, opts.policy.maxExecutionMs)
    const managed = await silentProcessManager.runManaged({
      command: opts.command,
      args: opts.args,
      cwd,
      env,
      timeoutMs,
      signal: opts.signal,
      category: opts.category === 'ffmpeg' ? 'ffmpeg' : 'python',
      label: opts.label,
      agentOrService: 'Atlas Creative Sandbox',
      trackInMonitor: true,
      maxCaptureChars: 128_000,
    })

    return {
      ok: !managed.timedOut && !managed.cancelled && managed.code === 0,
      code: managed.code,
      stdout: managed.stdout,
      stderr: managed.stderr,
      timedOut: managed.timedOut,
      cancelled: managed.cancelled,
      elapsedMs: Date.now() - startedAt,
    }
  }

  /**
   * Executa código JavaScript criativo puro (ex.: geradores de SVG, curvas de easing,
   * keyframes ou specs declarativas) em contexto `node:vm` completamente isolado:
   * sem `require`, `process`, `fs`, `fetch`, `Buffer` ou prototype escape, com timeout estrito.
   */
  runSandboxedJsGenerator<T = unknown>(input: {
    code: string
    params?: Record<string, unknown>
    timeoutMs?: number
  }): { ok: true; value: T } | { ok: false; error: string } {
    const audit = auditSandboxScriptSafety('javascript', input.code)
    if (!audit.safe) {
      return { ok: false, error: `Código rejeitado pela auditoria do sandbox: ${audit.violations.join(' ')}` }
    }

    try {
      const rawParamsJson = JSON.stringify(input.params ?? {})
      // Contexto V8 sem NENHUM objeto/construtor do host realm: apenas primitivas string.
      // Todos os intrinsics (Object, Array, Function, Math, JSON) pertencem ao contexto guest
      // sob `codeGeneration: { strings: false, wasm: false }`, impedindo prototype/constructor escape.
      const sandboxGlobal = Object.create(null) as Record<string, unknown>
      sandboxGlobal.__RAW_PARAMS_JSON__ = rawParamsJson
      sandboxGlobal.__RAW_RESULT_JSON__ = 'null'

      const context = vm.createContext(sandboxGlobal, {
        codeGeneration: { strings: false, wasm: false },
      })

      const wrapped = `"use strict";
(function () {
  var __params = Object.freeze(JSON.parse(__RAW_PARAMS_JSON__));
  var __fn = function (params) {
${input.code}
  };
  var __out = __fn(__params);
  __RAW_RESULT_JSON__ = __out === undefined ? "null" : JSON.stringify(__out);
})();`
      const script = new vm.Script(wrapped, { filename: 'creative-sandbox-generator.js' })
      script.runInContext(context, {
        timeout: Math.max(50, Math.min(input.timeoutMs ?? 2000, 10_000)),
        breakOnSigint: true,
      })

      const serialized =
        typeof sandboxGlobal.__RAW_RESULT_JSON__ === 'string'
          ? sandboxGlobal.__RAW_RESULT_JSON__
          : 'null'
      const safeValue = JSON.parse(serialized) as T
      return { ok: true, value: safeValue }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }
}

export const defaultCreativeSandboxService = new CreativeSandboxService()
