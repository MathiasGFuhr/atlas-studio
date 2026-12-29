/**
 * Contratos da Fase 2 — Creative Sandbox, Dependency Manager e Persistent Jobs.
 */

import fs from 'node:fs'
import path from 'node:path'
import type { CreativeLicensePolicyStatus } from './types'

export interface CreativeSandboxPolicy {
  policyId: string
  projectId: string
  runId: string
  /** Raízes autorizadas apenas para leitura (ex.: mídias da produção, runtime cache/models). */
  allowedReadRoots: string[]
  /** Raízes autorizadas para escrita (ex.: workspace isolado da produção, pasta de saída). */
  allowedWriteRoots: string[]
  /** Diretório temporário exclusivo desta produção. */
  tempDir: string
  /** Raízes explicitamente proibidas (código-fonte do Atlas, Windows, credenciais, outros projetos). */
  forbiddenRoots: string[]
  allowNetwork: boolean
  allowedNetworkHosts: string[]
  maxExecutionMs: number
  maxMemoryMb: number
  isolationVerified: boolean
}

export interface SandboxPathCheckResult {
  allowed: boolean
  resolvedPath: string
  reason: string | null
}

export interface SandboxScriptAuditResult {
  safe: boolean
  violations: string[]
}

const SENSITIVE_ENV_KEY_PATTERNS: RegExp[] = [
  /api[_-]?key/i,
  /secret/i,
  /token/i,
  /password/i,
  /passwd/i,
  /credential/i,
  /private[_-]?key/i,
  /^anthropic_/i,
  /^openai_/i,
  /^runpod_/i,
  /^supabase_/i,
  /^aws_/i,
  /^google_application_credentials$/i,
  /^github_/i,
  /^gh_/i,
  /^pexels_/i,
  /^pixabay_/i,
  /^flow_/i,
  /^hf_token$/i,
  /^atlas_.*(secret|token|key|cookie|auth)/i,
]

const SAFE_SYSTEM_ENV_ALLOWLIST = new Set([
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  'PATH',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
  'LANG',
  'LC_ALL',
  'TERM',
  'SYSTEMDRIVE',
])

function normalizeForComparison(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function resolveRealIfPossible(targetPath: string): string {
  const resolved = path.resolve(targetPath)
  try {
    return fs.realpathSync.native ? fs.realpathSync.native(resolved) : fs.realpathSync(resolved)
  } catch {
    // Se o arquivo ainda não existe, resolve o diretório pai existente para impedir escape por symlink/junction.
    const parent = path.dirname(resolved)
    if (parent && parent !== resolved) {
      try {
        const realParent = fs.realpathSync.native ? fs.realpathSync.native(parent) : fs.realpathSync(parent)
        return path.join(realParent, path.basename(resolved))
      } catch {
        return resolved
      }
    }
    return resolved
  }
}

function isInsideRoot(candidate: string, root: string): boolean {
  const normCand = normalizeForComparison(candidate)
  const normRoot = normalizeForComparison(root)
  if (normCand === normRoot) return true
  const rel = path.relative(normRoot, normCand)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/**
 * Valida acesso de leitura ou escrita contra a política do Creative Sandbox (Seção 24).
 * Resolve symlinks/junctions reais e rejeita acesso ao código do Atlas, credenciais ou outros projetos.
 */
export function validateSandboxPathAccess(
  targetPath: string,
  mode: 'read' | 'write',
  policy: CreativeSandboxPolicy,
): SandboxPathCheckResult {
  if (!targetPath || !String(targetPath).trim()) {
    return { allowed: false, resolvedPath: '', reason: 'Caminho vazio rejeitado pelo Creative Sandbox.' }
  }
  const trimmedRaw = String(targetPath).trim()
  if (trimmedRaw.includes('\0')) {
    return { allowed: false, resolvedPath: '', reason: 'Caminho com byte nulo rejeitado pelo Creative Sandbox.' }
  }
  if (/^(\\\\[?.]\\|\/\/[?.]\/)/.test(trimmedRaw)) {
    return {
      allowed: false,
      resolvedPath: '',
      reason: 'Caminho de dispositivo Windows (\\\\?\\ ou \\\\.\\) bloqueado pelo Creative Sandbox.',
    }
  }
  if (/^(\\\\|\/\/)/.test(trimmedRaw)) {
    return {
      allowed: false,
      resolvedPath: '',
      reason: 'Caminho de rede UNC bloqueado pelo Creative Sandbox.',
    }
  }
  const withoutDrive = /^[A-Za-z]:/.test(trimmedRaw) ? trimmedRaw.slice(2) : trimmedRaw
  if (withoutDrive.includes(':')) {
    return {
      allowed: false,
      resolvedPath: '',
      reason: 'Caminho com NTFS Alternate Data Stream (:) bloqueado pelo Creative Sandbox.',
    }
  }
  for (const seg of withoutDrive.split(/[\\/]+/).filter(Boolean)) {
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(seg)) {
      return {
        allowed: false,
        resolvedPath: '',
        reason: `Nome de dispositivo reservado do Windows ("${seg}") bloqueado pelo Creative Sandbox.`,
      }
    }
  }
  const resolvedPath = resolveRealIfPossible(trimmedRaw)

  // Checa arquivos sensíveis explícitos (mesmo que alguém tente passar dentro de uma pasta permitida)
  const baseName = path.basename(resolvedPath).toLowerCase()
  if (
    baseName === '.env' ||
    baseName.startsWith('.env.') ||
    baseName.endsWith('.pem') ||
    baseName.endsWith('.key') ||
    baseName === 'id_rsa' ||
    baseName === 'atlas-studio.db'
  ) {
    return {
      allowed: false,
      resolvedPath,
      reason: `Acesso negado pelo Creative Sandbox ao arquivo sensível "${baseName}".`,
    }
  }

  for (const forbidden of policy.forbiddenRoots) {
    if (!forbidden) continue
    if (isInsideRoot(resolvedPath, resolveRealIfPossible(forbidden))) {
      return {
        allowed: false,
        resolvedPath,
        reason: `Acesso bloqueado pelo Creative Sandbox: caminho pertence à zona protegida (${forbidden}).`,
      }
    }
  }

  const allowedRoots =
    mode === 'write'
      ? [...policy.allowedWriteRoots, policy.tempDir]
      : [...policy.allowedReadRoots, ...policy.allowedWriteRoots, policy.tempDir]

  for (const root of allowedRoots) {
    if (!root) continue
    if (isInsideRoot(resolvedPath, resolveRealIfPossible(root))) {
      return { allowed: true, resolvedPath, reason: null }
    }
  }

  return {
    allowed: false,
    resolvedPath,
    reason: `Acesso de ${mode === 'write' ? 'escrita' : 'leitura'} fora das raízes autorizadas da produção (${policy.projectId}/${policy.runId}).`,
  }
}

/**
 * Constrói ambiente de processo filho sanitizado: remove TODAS as credenciais, API keys e tokens,
 * redireciona TEMP/TMP para a pasta efêmera do sandbox e bloqueia rede quando `allowNetwork=false`.
 */
export function buildSanitizedChildEnv(
  baseEnv: NodeJS.ProcessEnv,
  opts: {
    tempDir: string
    allowNetwork: boolean
    extraSafeEnv?: Record<string, string>
  },
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {}

  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue
    const upper = key.toUpperCase()
    const isSensitive = SENSITIVE_ENV_KEY_PATTERNS.some((rx) => rx.test(key))
    if (isSensitive) continue
    if (SAFE_SYSTEM_ENV_ALLOWLIST.has(upper)) {
      clean[key] = value
    }
  }

  clean.TEMP = opts.tempDir
  clean.TMP = opts.tempDir
  clean.TMPDIR = opts.tempDir
  clean.PYTHONNOUSERSITE = '1'
  clean.PYTHONUTF8 = '1'
  clean.PYTHONDONTWRITEBYTECODE = '1'
  clean.PIP_DISABLE_PIP_VERSION_CHECK = '1'
  clean.HYPERFRAMES_TELEMETRY = '0'
  clean.DO_NOT_TRACK = '1'
  clean.ATLAS_CREATIVE_SANDBOX = '1'

  if (!opts.allowNetwork) {
    clean.HTTP_PROXY = 'http://127.0.0.1:0'
    clean.HTTPS_PROXY = 'http://127.0.0.1:0'
    clean.ALL_PROXY = 'http://127.0.0.1:0'
    clean.NO_PROXY = ''
    clean.HF_HUB_OFFLINE = '1'
    clean.TRANSFORMERS_OFFLINE = '1'
  }

  if (opts.extraSafeEnv) {
    for (const [k, v] of Object.entries(opts.extraSafeEnv)) {
      if (!SENSITIVE_ENV_KEY_PATTERNS.some((rx) => rx.test(k))) {
        clean[k] = v
      }
    }
  }

  return clean
}

const PYTHON_FORBIDDEN_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  { rx: /\bimport\s+subprocess\b|\bfrom\s+subprocess\s+import\b/i, reason: 'Subprocessos arbitrários são proibidos em scripts criativos Python.' },
  { rx: /\bos\.system\s*\(|\bos\.popen\s*\(|\bos\.exec[a-z]*\s*\(/i, reason: 'Execução de shell via os.system/popen/exec é proibida.' },
  { rx: /\bimport\s+winreg\b|\b_winreg\b/i, reason: 'Acesso ao Registro do Windows é proibido.' },
  { rx: /\bos\.environ\b/i, reason: 'Leitura direta de os.environ é proibida em scripts criativos.' },
  { rx: /\bimport\s+(socket|urllib|requests|httpx|aiohttp)\b|\bfrom\s+(socket|urllib|requests|httpx|aiohttp)\s+import\b/i, reason: 'Acesso direto à rede é proibido em scripts criativos sandboxed.' },
  { rx: /\bctypes\b|\bcffi\b/i, reason: 'Chamadas nativas ctypes/cffi são proibidas em scripts criativos.' },
  { rx: /\bshutil\.rmtree\s*\(\s*['"][A-Za-z]:\\|\/['"]/i, reason: 'Remoção recursiva em raiz do sistema é proibida.' },
]

const JS_HTML_FORBIDDEN_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  { rx: /\brequire\s*\(\s*['"](child_process|fs|node:fs|node:child_process|os|net|http|https)['"]\s*\)/i, reason: 'Módulos privilegiados Node.js são proibidos no Creative Sandbox.' },
  { rx: /\bprocess\.(env|exit|kill|binding|dlopen)\b/i, reason: 'Acesso a process.env/kill/binding é proibido.' },
  { rx: /\bipcRenderer\b|\belectron\b/i, reason: 'Acesso direto a Electron/IPC é proibido em composições criativas.' },
  { rx: /\bfetch\s*\(\s*['"]https?:\/\/|\bXMLHttpRequest\b|\bWebSocket\s*\(/i, reason: 'Requisições de rede externas são proibidas em composições sandboxed.' },
  { rx: /\bdocument\.cookie\b|\blocalStorage\b/i, reason: 'Acesso a cookies/storage do navegador é proibido.' },
]

const BLENDER_FORBIDDEN_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  ...PYTHON_FORBIDDEN_PATTERNS,
  { rx: /\bbpy\.ops\.wm\.open_mainfile\s*\(\s*filepath\s*=\s*['"][^'"]*(\.\.|Windows|Program Files)/i, reason: 'Abertura de arquivo fora do sandbox Blender é proibida.' },
]

export function auditSandboxScriptSafety(
  language: 'python' | 'javascript' | 'html_css_svg' | 'glsl' | 'blender_python',
  sourceCode: string,
): SandboxScriptAuditResult {
  const code = String(sourceCode ?? '')
  const violations: string[] = []
  if (!code.trim()) {
    return { safe: false, violations: ['Código-fonte vazio.'] }
  }
  if (code.length > 512_000) {
    violations.push('Código criativo excede o limite de segurança (512 KB).')
  }

  const rules =
    language === 'python'
      ? PYTHON_FORBIDDEN_PATTERNS
      : language === 'blender_python'
        ? BLENDER_FORBIDDEN_PATTERNS
        : language === 'glsl'
          ? []
          : JS_HTML_FORBIDDEN_PATTERNS

  for (const rule of rules) {
    if (rule.rx.test(code)) {
      violations.push(rule.reason)
    }
  }

  return { safe: violations.length === 0, violations }
}

export type DependencyInstallKind =
  | 'python_venv_package'
  | 'node_isolated_package'
  | 'onnx_model'
  | 'isolated_font'

export interface ApprovedDependencySpec {
  id: string
  resourceId: string
  name: string
  kind: DependencyInstallKind
  pinnedVersion: string
  packageSpecifier: string
  /** Pacotes adicionais instalados no mesmo comando (ex.: ecossistema Remotion com versões sincronizadas). */
  extraPackages?: readonly string[]
  /** Subambiente Node isolado alvo quando `kind === 'node_isolated_package'`. */
  targetNodeEnv?: 'node_motion' | 'remotion'
  importProbeName?: string
  officialOrigin: string
  license: string
  licensePolicy: CreativeLicensePolicyStatus
  downloadUrl?: string
  expectedSha256?: string
  targetSubdir?: string
  estimatedSizeMb: number
  requiresNetworkDownload: boolean
}

export interface PrepareDependencyStep {
  step:
    | 'consult_availability'
    | 'verify_version'
    | 'verify_compatibility'
    | 'reuse_or_prepare'
    | 'functional_validation'
    | 'expose_to_agent'
  status: 'ok' | 'skipped' | 'failed'
  detail: string
  elapsedMs: number
}

export interface PrepareDependencyResult {
  ok: boolean
  dependencyId: string
  resourceId: string
  version: string | null
  reusedExisting: boolean
  sharedInstallPath: string | null
  productionWorkspacePath: string | null
  validationPassed: boolean
  validationDetail: string
  steps: PrepareDependencyStep[]
  totalElapsedMs: number
  error?: string
}

export type CreativeJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'

export interface CreativeJobRecord {
  jobId: string
  projectId: string
  runId: string
  toolId: string
  label: string
  status: CreativeJobStatus
  progressPercent: number
  stageLabel: string
  inputSummary: Record<string, unknown>
  outputSummary: Record<string, unknown> | null
  outputArtifactPaths: string[]
  error: string | null
  cancellable: boolean
  createdAt: string
  updatedAt: string
  completedAt: string | null
}
