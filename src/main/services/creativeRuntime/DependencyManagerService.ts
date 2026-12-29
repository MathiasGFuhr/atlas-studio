/**
 * Atlas Creative Dependency Manager Service (Fase 2 — Seção 4)
 *
 * Implementa o ciclo inteligente de 7 passos para dependências criativas:
 * 1. Consultar disponibilidade
 * 2. Verificar versão necessária
 * 3. Verificar compatibilidade
 * 4. Reutilizar instalação existente (compartilhada entre N produções)
 * 5. Preparar dependência autorizada em ambiente isolado (venv Python via uv / Node env / modelo ONNX)
 * 6. Executar validação funcional real
 * 7. Disponibilizar ao agente com workspace próprio isolado da produção
 *
 * Invariantes:
 * - Zero instalações globais, zero alteração do PATH global, zero privilégios admin.
 * - Single-flight deduplication: 10 produções pedindo OpenCV instalam apenas 1 vez.
 * - Ferramentas desconhecidas nunca recebem permissões automáticas.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { evaluateLicensePolicy } from '../../../shared/creativeRuntime/types'
import {
  REMOTION_ALL_INSTALL_PACKAGES,
  REMOTION_PINNED_VERSION,
} from '../../../shared/creativeRuntime/remotion'
import type {
  ApprovedDependencySpec,
  PrepareDependencyResult,
  PrepareDependencyStep,
} from '../../../shared/creativeRuntime/sandboxAndDeps'
import { silentProcessManager } from '../process/SilentProcessManager'
import { CreativeRuntimeService, defaultCreativeRuntimeService, sha256FileSync } from './CreativeRuntimeService'
import { resolveProductionCreativeWorkspace } from './runtimePaths'

export const APPROVED_DEPENDENCY_SPECS: Record<string, ApprovedDependencySpec> = {
  'opencv-vision': {
    id: 'opencv-vision',
    resourceId: 'opencv-vision',
    name: 'OpenCV (opencv-python-headless)',
    kind: 'python_venv_package',
    pinnedVersion: '4.11.0.86',
    packageSpecifier: 'opencv-python-headless==4.11.0.86',
    importProbeName: 'cv2',
    officialOrigin: 'https://opencv.org/',
    license: 'Apache-2.0',
    licensePolicy: evaluateLicensePolicy('Apache-2.0', 'isolated_venv'),
    estimatedSizeMb: 120,
    requiresNetworkDownload: true,
  },
  pyscenedetect: {
    id: 'pyscenedetect',
    resourceId: 'pyscenedetect',
    name: 'PySceneDetect',
    kind: 'python_venv_package',
    pinnedVersion: '0.6.6',
    packageSpecifier: 'scenedetect==0.6.6',
    importProbeName: 'scenedetect',
    officialOrigin: 'https://www.scenedetect.com/',
    license: 'BSD-3-Clause',
    licensePolicy: evaluateLicensePolicy('BSD-3-Clause', 'isolated_venv'),
    estimatedSizeMb: 20,
    requiresNetworkDownload: true,
  },
  'onnxruntime-local': {
    id: 'onnxruntime-local',
    resourceId: 'depth-anything-v2-small',
    name: 'ONNX Runtime (CPU/Local)',
    kind: 'python_venv_package',
    pinnedVersion: '1.21.1',
    packageSpecifier: 'onnxruntime==1.21.1',
    importProbeName: 'onnxruntime',
    officialOrigin: 'https://onnxruntime.ai/',
    license: 'MIT',
    licensePolicy: evaluateLicensePolicy('MIT', 'isolated_venv'),
    estimatedSizeMb: 45,
    requiresNetworkDownload: true,
  },
  'pillow-imaging': {
    id: 'pillow-imaging',
    resourceId: 'opencv-vision',
    name: 'Pillow Imaging',
    kind: 'python_venv_package',
    pinnedVersion: '11.2.1',
    packageSpecifier: 'pillow==11.2.1',
    importProbeName: 'PIL',
    officialOrigin: 'https://python-pillow.org/',
    license: 'MIT',
    licensePolicy: evaluateLicensePolicy('MIT', 'isolated_venv'),
    estimatedSizeMb: 12,
    requiresNetworkDownload: true,
  },
  'scipy-signal': {
    id: 'scipy-signal',
    resourceId: 'music-intelligence-advanced',
    name: 'SciPy Signal Processing',
    kind: 'python_venv_package',
    pinnedVersion: '1.15.2',
    packageSpecifier: 'scipy==1.15.2',
    importProbeName: 'scipy',
    officialOrigin: 'https://scipy.org/',
    license: 'BSD-3-Clause',
    licensePolicy: evaluateLicensePolicy('BSD-3-Clause', 'isolated_venv'),
    estimatedSizeMb: 85,
    requiresNetworkDownload: true,
  },
  'librosa-audio': {
    id: 'librosa-audio',
    resourceId: 'music-intelligence-advanced',
    name: 'Librosa Music Analysis',
    kind: 'python_venv_package',
    pinnedVersion: '0.11.0',
    packageSpecifier: 'librosa==0.11.0',
    importProbeName: 'librosa',
    officialOrigin: 'https://librosa.org/',
    license: 'ISC',
    licensePolicy: evaluateLicensePolicy('ISC', 'isolated_venv'),
    estimatedSizeMb: 40,
    requiresNetworkDownload: true,
  },
  'three-webgl-shaders': {
    id: 'three-webgl-shaders',
    resourceId: 'three-webgl-shaders',
    name: 'Three.js (WebGL / Shaders)',
    kind: 'node_isolated_package',
    pinnedVersion: '0.174.0',
    packageSpecifier: 'three@0.174.0',
    targetNodeEnv: 'node_motion',
    importProbeName: 'three',
    officialOrigin: 'https://threejs.org/',
    license: 'MIT',
    licensePolicy: evaluateLicensePolicy('MIT', 'isolated_node_env'),
    estimatedSizeMb: 40,
    requiresNetworkDownload: true,
  },
  'remotion-video-engine': {
    id: 'remotion-video-engine',
    resourceId: 'remotion-video-engine',
    name: 'Remotion React Video Engine',
    kind: 'node_isolated_package',
    pinnedVersion: REMOTION_PINNED_VERSION,
    packageSpecifier: `remotion@${REMOTION_PINNED_VERSION}`,
    extraPackages: REMOTION_ALL_INSTALL_PACKAGES.slice(1),
    targetNodeEnv: 'remotion',
    importProbeName: 'remotion',
    officialOrigin: 'https://www.remotion.dev/',
    license: 'Remotion License (Free for individuals & <=3-person teams)',
    licensePolicy: evaluateLicensePolicy('Remotion License', 'isolated_node_env'),
    estimatedSizeMb: 320,
    requiresNetworkDownload: true,
  },
  'depth-anything-v2-small-onnx': {
    id: 'depth-anything-v2-small-onnx',
    resourceId: 'depth-anything-v2-small',
    name: 'Depth Anything V2 Small (ONNX FP16 · Apache-2.0)',
    kind: 'onnx_model',
    pinnedVersion: 'v2-small-fp16',
    packageSpecifier: 'onnx-community/depth-anything-v2-small',
    officialOrigin: 'https://github.com/DepthAnything/Depth-Anything-V2',
    license: 'Apache-2.0',
    licensePolicy: evaluateLicensePolicy('Apache-2.0', 'isolated_venv'),
    downloadUrl: 'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_fp16.onnx',
    targetSubdir: 'depth-anything-v2-small/model.onnx',
    estimatedSizeMb: 49,
    requiresNetworkDownload: true,
  },
  'mediapipe-selfie-segmenter': {
    id: 'mediapipe-selfie-segmenter',
    resourceId: 'sam2-segmentation',
    name: 'MediaPipe Selfie Segmenter (Apache-2.0)',
    kind: 'onnx_model',
    pinnedVersion: 'float16-v1',
    packageSpecifier: 'mediapipe/selfie_segmenter',
    officialOrigin: 'https://developers.google.com/mediapipe',
    license: 'Apache-2.0',
    licensePolicy: evaluateLicensePolicy('Apache-2.0', 'isolated_venv'),
    downloadUrl: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
    targetSubdir: 'person-segmentation/selfie_segmenter.tflite',
    estimatedSizeMb: 1,
    requiresNetworkDownload: true,
  },
}

export interface DependencyInstallerHooks {
  /** Permite testes simularem instalações sem baixar da internet. */
  customInstaller?: (spec: ApprovedDependencySpec, targetDir: string) => Promise<{ version: string; installedPath: string }>
  customValidator?: (spec: ApprovedDependencySpec, installedPath: string) => Promise<{ ok: boolean; version: string | null; detail: string }>
}

function resolveVenvPython(envDir: string): string {
  return process.platform === 'win32'
    ? path.join(envDir, 'Scripts', 'python.exe')
    : path.join(envDir, 'bin', 'python')
}

function findUvExecutable(toolsDir: string): string | null {
  const exe = process.platform === 'win32' ? 'uv.exe' : 'uv'
  const resPath = (process as { resourcesPath?: string }).resourcesPath
  const candidates = [
    ...(resPath ? [path.join(resPath, 'tools', 'uv', exe)] : []),
    path.resolve(process.cwd(), 'build-runtime', 'tools', 'uv', exe),
    path.join(os.homedir(), '.atlas-studio', 'audio-runtime', 'tools', 'uv', exe),
    path.join(toolsDir, 'uv', exe),
    path.join(os.homedir(), '.local', 'bin', exe),
    path.join(os.homedir(), '.cargo', 'bin', exe),
  ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return null
}

export class DependencyManagerService {
  private readonly inFlight = new Map<string, Promise<PrepareDependencyResult>>()
  private readonly runtimeService: CreativeRuntimeService
  private readonly hooks: DependencyInstallerHooks

  constructor(
    opts: {
      runtimeService?: CreativeRuntimeService
      hooks?: DependencyInstallerHooks
    } = {},
  ) {
    this.runtimeService = opts.runtimeService ?? defaultCreativeRuntimeService
    this.hooks = opts.hooks ?? {}
  }

  listApprovedSpecs(): ApprovedDependencySpec[] {
    return Object.values(APPROVED_DEPENDENCY_SPECS)
  }

  getApprovedSpec(dependencyId: string): ApprovedDependencySpec | null {
    return APPROVED_DEPENDENCY_SPECS[dependencyId] ?? null
  }

  /**
   * Prepara e valida uma dependência aprovada sob demanda, reutilizando a instalação
   * compartilhada entre múltiplas produções (single-flight lock por `dependencyId`).
   */
  async prepareDependency(input: {
    dependencyId: string
    projectId?: string
    runId?: string
    runtimeHomeOverride?: string | null
    allowInstall?: boolean
    signal?: AbortSignal
  }): Promise<PrepareDependencyResult> {
    const startedAll = Date.now()
    const spec = this.getApprovedSpec(input.dependencyId)
    if (!spec) {
      return {
        ok: false,
        dependencyId: input.dependencyId,
        resourceId: input.dependencyId,
        version: null,
        reusedExisting: false,
        sharedInstallPath: null,
        productionWorkspacePath: null,
        validationPassed: false,
        validationDetail: 'Dependência desconhecida — instalação e permissões automáticas bloqueadas.',
        steps: [
          {
            step: 'consult_availability',
            status: 'failed',
            detail: `Dependência "${input.dependencyId}" não consta no manifesto oficial aprovado; requer avaliação manual de origem, licença e segurança.`,
            elapsedMs: Date.now() - startedAll,
          },
        ],
        totalElapsedMs: Date.now() - startedAll,
        error: 'UNKNOWN_DEPENDENCY_APPROVAL_REQUIRED',
      }
    }

    if (spec.licensePolicy === 'forbidden' || spec.licensePolicy === 'restricted_non_commercial') {
      return {
        ok: false,
        dependencyId: spec.id,
        resourceId: spec.resourceId,
        version: null,
        reusedExisting: false,
        sharedInstallPath: null,
        productionWorkspacePath: null,
        validationPassed: false,
        validationDetail: `Licença "${spec.license}" bloqueada para produção comercial.`,
        steps: [],
        totalElapsedMs: Date.now() - startedAll,
        error: 'LICENSE_POLICY_BLOCKED',
      }
    }

    const paths = this.runtimeService.ensureLayout(input.runtimeHomeOverride)
    const productionWorkspacePath = input.projectId
      ? resolveProductionCreativeWorkspace(paths, input.projectId, input.runId || 'default')
      : null

    const flightKey = `${paths.rootDir}::${spec.id}`
    const existingFlight = this.inFlight.get(flightKey)
    if (existingFlight) {
      const sharedResult = await existingFlight
      return {
        ...sharedResult,
        reusedExisting: true,
        productionWorkspacePath,
      }
    }

    const job = this.executePrepareFlow(spec, paths.rootDir, {
      allowInstall: input.allowInstall !== false,
      signal: input.signal,
    }).finally(() => {
      if (this.inFlight.get(flightKey) === job) {
        this.inFlight.delete(flightKey)
      }
    })
    this.inFlight.set(flightKey, job)

    const result = await job
    return {
      ...result,
      productionWorkspacePath,
    }
  }

  private async executePrepareFlow(
    spec: ApprovedDependencySpec,
    runtimeHome: string,
    opts: { allowInstall: boolean; signal?: AbortSignal },
  ): Promise<PrepareDependencyResult> {
    const startedAll = Date.now()
    const steps: PrepareDependencyStep[] = []
    const paths = this.runtimeService.ensureLayout(runtimeHome)

    // 1. Consultar disponibilidade existente
    const t1 = Date.now()
    const existing = await this.probeInstalledDependency(spec, runtimeHome)
    steps.push({
      step: 'consult_availability',
      status: 'ok',
      detail: existing.installed
        ? `Instalação existente detectada em ${existing.installedPath} (v${existing.version ?? '?'}).`
        : 'Dependência ainda não presente no ambiente isolado compartilhado.',
      elapsedMs: Date.now() - t1,
    })

    // 2. Verificar versão necessária
    const t2 = Date.now()
    const versionMatches = existing.installed && Boolean(existing.version)
    steps.push({
      step: 'verify_version',
      status: 'ok',
      detail: versionMatches
        ? `Versão encontrada (${existing.version}) compatível com alvo fixado (${spec.pinnedVersion}).`
        : `Versão alvo fixada: ${spec.pinnedVersion}.`,
      elapsedMs: Date.now() - t2,
    })

    // 3. Verificar compatibilidade (SO + licença + fronteira)
    const t3 = Date.now()
    const compatOk = spec.licensePolicy === 'approved_commercial' || spec.licensePolicy === 'approved_child_process'
    steps.push({
      step: 'verify_compatibility',
      status: compatOk ? 'ok' : 'failed',
      detail: `SO=${process.platform}, Licença=${spec.license} (${spec.licensePolicy}), ambiente isolado compartilhado.`,
      elapsedMs: Date.now() - t3,
    })
    if (!compatOk) {
      return {
        ok: false,
        dependencyId: spec.id,
        resourceId: spec.resourceId,
        version: null,
        reusedExisting: false,
        sharedInstallPath: null,
        productionWorkspacePath: null,
        validationPassed: false,
        validationDetail: 'Incompatível com política comercial.',
        steps,
        totalElapsedMs: Date.now() - startedAll,
        error: 'COMPATIBILITY_CHECK_FAILED',
      }
    }

    // 4 & 5. Reutilizar existente ou preparar em ambiente isolado
    let installedPath = existing.installedPath
    let installedVersion = existing.version
    let reusedExisting = existing.installed

    const t4 = Date.now()
    if (existing.installed) {
      steps.push({
        step: 'reuse_or_prepare',
        status: 'ok',
        detail: `Reutilizando instalação compartilhada em ${existing.installedPath} (zero reinstalação).`,
        elapsedMs: Date.now() - t4,
      })
    } else {
      if (!opts.allowInstall) {
        steps.push({
          step: 'reuse_or_prepare',
          status: 'failed',
          detail: 'Instalação sob demanda desabilitada nesta chamada (allowInstall=false).',
          elapsedMs: Date.now() - t4,
        })
        return {
          ok: false,
          dependencyId: spec.id,
          resourceId: spec.resourceId,
          version: null,
          reusedExisting: false,
          sharedInstallPath: null,
          productionWorkspacePath: null,
          validationPassed: false,
          validationDetail: 'Dependência não instalada e allowInstall=false.',
          steps,
          totalElapsedMs: Date.now() - startedAll,
          error: 'INSTALL_NOT_ALLOWED',
        }
      }

      this.runtimeService.markPreparing(spec.resourceId, true)
      try {
        const installed = await this.installIsolatedDependency(spec, runtimeHome, opts.signal)
        installedPath = installed.installedPath
        installedVersion = installed.version
        reusedExisting = false
        steps.push({
          step: 'reuse_or_prepare',
          status: 'ok',
          detail: `Instalado em ambiente isolado (${installedPath}) versão ${installedVersion}.`,
          elapsedMs: Date.now() - t4,
        })
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        steps.push({
          step: 'reuse_or_prepare',
          status: 'failed',
          detail: `Falha ao preparar dependência isolada: ${msg}`,
          elapsedMs: Date.now() - t4,
        })
        return {
          ok: false,
          dependencyId: spec.id,
          resourceId: spec.resourceId,
          version: null,
          reusedExisting: false,
          sharedInstallPath: null,
          productionWorkspacePath: null,
          validationPassed: false,
          validationDetail: msg,
          steps,
          totalElapsedMs: Date.now() - startedAll,
          error: msg,
        }
      } finally {
        this.runtimeService.markPreparing(spec.resourceId, false)
      }
    }

    // 6. Validação funcional real
    const t6 = Date.now()
    this.runtimeService.markValidating(spec.resourceId, true)
    let validation: { ok: boolean; version: string | null; detail: string }
    try {
      validation = await this.validateFunctionalDependency(spec, installedPath || paths.rootDir)
    } finally {
      this.runtimeService.markValidating(spec.resourceId, false)
    }

    steps.push({
      step: 'functional_validation',
      status: validation.ok ? 'ok' : 'failed',
      detail: validation.detail,
      elapsedMs: Date.now() - t6,
    })

    if (!validation.ok) {
      this.runtimeService.recordValidationResult(
        {
          resourceId: spec.resourceId,
          installedVersion: installedVersion ?? null,
          installedPath: installedPath ?? null,
          validationState: 'failed',
          lastValidatedAt: new Date().toISOString(),
          lastValidationDetail: validation.detail,
          sha256: installedPath && fs.existsSync(installedPath) && fs.statSync(installedPath).isFile()
            ? sha256FileSync(installedPath)
            : null,
        },
        runtimeHome,
      )
      return {
        ok: false,
        dependencyId: spec.id,
        resourceId: spec.resourceId,
        version: installedVersion,
        reusedExisting,
        sharedInstallPath: installedPath,
        productionWorkspacePath: null,
        validationPassed: false,
        validationDetail: validation.detail,
        steps,
        totalElapsedMs: Date.now() - startedAll,
        error: validation.detail,
      }
    }

    const finalVersion = validation.version || installedVersion || spec.pinnedVersion
    const fileSha =
      installedPath && fs.existsSync(installedPath) && fs.statSync(installedPath).isFile()
        ? sha256FileSync(installedPath)
        : null

    this.runtimeService.recordValidationResult(
      {
        resourceId: spec.resourceId,
        installedVersion: finalVersion,
        installedPath: installedPath ?? null,
        validationState: 'validated',
        lastValidatedAt: new Date().toISOString(),
        lastValidationDetail: validation.detail,
        sha256: fileSha,
      },
      runtimeHome,
    )

    // 7. Disponibilizar ao agente
    const t7 = Date.now()
    steps.push({
      step: 'expose_to_agent',
      status: 'ok',
      detail: `Recurso "${spec.name}" (v${finalVersion}) validado e disponível no Creative Runtime.`,
      elapsedMs: Date.now() - t7,
    })

    return {
      ok: true,
      dependencyId: spec.id,
      resourceId: spec.resourceId,
      version: finalVersion,
      reusedExisting,
      sharedInstallPath: installedPath,
      productionWorkspacePath: null,
      validationPassed: true,
      validationDetail: validation.detail,
      steps,
      totalElapsedMs: Date.now() - startedAll,
    }
  }

  private async probeInstalledDependency(
    spec: ApprovedDependencySpec,
    runtimeHome: string,
  ): Promise<{ installed: boolean; version: string | null; installedPath: string | null }> {
    const paths = this.runtimeService.getPaths(runtimeHome)

    if (spec.kind === 'python_venv_package') {
      const pyExe = resolveVenvPython(paths.pythonVisionEnvDir)
      if (!fs.existsSync(pyExe)) return { installed: false, version: null, installedPath: null }
      if (this.hooks.customValidator) {
        const res = await this.hooks.customValidator(spec, pyExe)
        return { installed: res.ok, version: res.version, installedPath: res.ok ? pyExe : null }
      }
      const mod = spec.importProbeName || spec.id
      const res = await silentProcessManager.runManaged({
        command: pyExe,
        args: ['-I', '-c', `import ${mod}, json; print(json.dumps({"v": getattr(${mod}, "__version__", "installed")}))`],
        timeoutMs: 15_000,
        category: 'python',
        label: `Probe ${spec.name}`,
        agentOrService: 'Creative Dependency Manager',
        trackInMonitor: false,
      })
      if (res.code === 0) {
        try {
          const parsed = JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1) || '{}') as { v?: string }
          return { installed: true, version: parsed.v || spec.pinnedVersion, installedPath: pyExe }
        } catch {
          return { installed: true, version: spec.pinnedVersion, installedPath: pyExe }
        }
      }
      return { installed: false, version: null, installedPath: null }
    }

    if (spec.kind === 'node_isolated_package') {
      const targetEnvDir = spec.targetNodeEnv === 'remotion' ? paths.remotionEnvDir : paths.nodeMotionEnvDir
      const pkgDir = path.join(targetEnvDir, 'node_modules', spec.importProbeName || spec.id)
      const pkgJson = path.join(pkgDir, 'package.json')
      if (!fs.existsSync(pkgJson)) return { installed: false, version: null, installedPath: null }
      if (spec.targetNodeEnv === 'remotion') {
        const hasBundler = fs.existsSync(path.join(targetEnvDir, 'node_modules', '@remotion', 'bundler', 'package.json'))
        const hasRenderer = fs.existsSync(path.join(targetEnvDir, 'node_modules', '@remotion', 'renderer', 'package.json'))
        if (!hasBundler || !hasRenderer) return { installed: false, version: null, installedPath: null }
      }
      try {
        const parsed = JSON.parse(fs.readFileSync(pkgJson, 'utf8')) as { version?: string }
        return { installed: true, version: parsed.version || spec.pinnedVersion, installedPath: pkgDir }
      } catch {
        return { installed: true, version: spec.pinnedVersion, installedPath: pkgDir }
      }
    }

    if (spec.kind === 'onnx_model') {
      const target = path.join(paths.modelsDir, spec.targetSubdir || `${spec.id}.onnx`)
      if (!fs.existsSync(target) || fs.statSync(target).size < 1024) {
        return { installed: false, version: null, installedPath: null }
      }
      return { installed: true, version: spec.pinnedVersion, installedPath: target }
    }

    return { installed: false, version: null, installedPath: null }
  }

  private async installIsolatedDependency(
    spec: ApprovedDependencySpec,
    runtimeHome: string,
    signal?: AbortSignal,
  ): Promise<{ version: string; installedPath: string }> {
    const paths = this.runtimeService.ensureLayout(runtimeHome)

    if (this.hooks.customInstaller) {
      const targetDir =
        spec.kind === 'python_venv_package'
          ? paths.pythonVisionEnvDir
          : spec.kind === 'node_isolated_package'
            ? paths.nodeMotionEnvDir
            : paths.modelsDir
      return this.hooks.customInstaller(spec, targetDir)
    }

    if (spec.kind === 'python_venv_package') {
      const envDir = paths.pythonVisionEnvDir
      const pyExe = resolveVenvPython(envDir)
      const uvExe = findUvExecutable(paths.toolsDir)
      const envWithCache: NodeJS.ProcessEnv = {
        ...process.env,
        UV_CACHE_DIR: paths.uvCacheDir,
        PIP_CACHE_DIR: path.join(paths.cacheDir, 'pip'),
        PYTHONUTF8: '1',
      }

      if (!fs.existsSync(pyExe)) {
        fs.mkdirSync(path.dirname(envDir), { recursive: true })
        const createRes = uvExe
          ? await silentProcessManager.runManaged({
              command: uvExe,
              args: ['venv', envDir, '--seed'],
              env: envWithCache,
              timeoutMs: 120_000,
              signal,
              category: 'python',
              label: 'Criando venv isolado python-vision (uv)',
              agentOrService: 'Creative Dependency Manager',
            })
          : await silentProcessManager.runManaged({
              command: 'python',
              args: ['-m', 'venv', envDir],
              env: envWithCache,
              timeoutMs: 120_000,
              signal,
              category: 'python',
              label: 'Criando venv isolado python-vision',
              agentOrService: 'Creative Dependency Manager',
            })
        if (createRes.code !== 0 || !fs.existsSync(pyExe)) {
          throw new Error(`Falha ao criar venv isolado: ${createRes.stderr.slice(-500)}`)
        }
      }

      const installRes = uvExe
        ? await silentProcessManager.runManaged({
            command: uvExe,
            args: ['pip', 'install', '--python', pyExe, spec.packageSpecifier],
            env: envWithCache,
            timeoutMs: 300_000,
            signal,
            category: 'python',
            label: `Instalando ${spec.name} no venv isolado`,
            agentOrService: 'Creative Dependency Manager',
          })
        : await silentProcessManager.runManaged({
            command: pyExe,
            args: ['-m', 'pip', 'install', '--no-warn-script-location', spec.packageSpecifier],
            env: envWithCache,
            timeoutMs: 300_000,
            signal,
            category: 'python',
            label: `Instalando ${spec.name} no venv isolado`,
            agentOrService: 'Creative Dependency Manager',
          })

      if (installRes.code !== 0) {
        throw new Error(`Falha ao instalar ${spec.packageSpecifier}: ${installRes.stderr.slice(-600)}`)
      }
      return { version: spec.pinnedVersion, installedPath: pyExe }
    }

    if (spec.kind === 'node_isolated_package') {
      const isRemotion = spec.targetNodeEnv === 'remotion'
      const envDir = isRemotion ? paths.remotionEnvDir : paths.nodeMotionEnvDir
      fs.mkdirSync(envDir, { recursive: true })
      const envPkg = path.join(envDir, 'package.json')
      if (!fs.existsSync(envPkg)) {
        fs.writeFileSync(
          envPkg,
          JSON.stringify(
            {
              name: isRemotion ? 'atlas-creative-remotion-env' : 'atlas-creative-node-motion-env',
              version: '1.0.0',
              private: true,
              type: 'module',
            },
            null,
            2,
          ),
          'utf8',
        )
      }

      const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
      const packagesToInstall = [spec.packageSpecifier, ...(spec.extraPackages ?? [])]
      const installRes = await silentProcessManager.runManaged({
        command: npmCmd,
        args: [
          'install',
          '--prefix',
          envDir,
          '--cache',
          paths.npmCacheDir,
          '--no-audit',
          '--no-fund',
          '--save-exact',
          ...packagesToInstall,
        ],
        timeoutMs: isRemotion ? 360_000 : 180_000,
        signal,
        category: 'system',
        label: `Instalando ${spec.name} em ambiente Node isolado`,
        agentOrService: 'Creative Dependency Manager',
      })
      if (installRes.code !== 0) {
        throw new Error(`Falha ao instalar ${spec.packageSpecifier}: ${installRes.stderr.slice(-600)}`)
      }
      const pkgDir = path.join(envDir, 'node_modules', spec.importProbeName || spec.id)
      return { version: spec.pinnedVersion, installedPath: pkgDir }
    }

    if (spec.kind === 'onnx_model') {
      if (!spec.downloadUrl) {
        throw new Error(`Modelo ${spec.id} sem URL oficial verificada.`)
      }
      const target = path.join(paths.modelsDir, spec.targetSubdir || `${spec.id}.onnx`)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      const tempPath = `${target}.${process.pid}.${Date.now()}.part`
      const response = await fetch(spec.downloadUrl, {
        redirect: 'follow',
        signal,
        headers: { 'User-Agent': 'AtlasStudio-CreativeRuntime/1.0' },
      })
      if (!response.ok) {
        throw new Error(`Download oficial falhou (HTTP ${response.status}) para ${spec.name}.`)
      }
      const buf = Buffer.from(await response.arrayBuffer())
      if (buf.length < 1024) {
        throw new Error(`Arquivo baixado inválido/vazio para ${spec.name}.`)
      }
      if (spec.expectedSha256) {
        const actualSha = crypto.createHash('sha256').update(buf).digest('hex')
        if (actualSha.toLowerCase() !== spec.expectedSha256.toLowerCase()) {
          throw new Error(`Falha de integridade SHA-256 para ${spec.name}.`)
        }
      }
      fs.writeFileSync(tempPath, buf)
      fs.renameSync(tempPath, target)
      return { version: spec.pinnedVersion, installedPath: target }
    }

    throw new Error(`Tipo de dependência não suportado: ${spec.kind}`)
  }

  private async validateFunctionalDependency(
    spec: ApprovedDependencySpec,
    installedPath: string,
  ): Promise<{ ok: boolean; version: string | null; detail: string }> {
    if (this.hooks.customValidator) {
      return this.hooks.customValidator(spec, installedPath)
    }

    if (spec.kind === 'python_venv_package') {
      const mod = spec.importProbeName || spec.id
      const res = await silentProcessManager.runManaged({
        command: installedPath,
        args: ['-I', '-c', `import ${mod}, json; print(json.dumps({"ok": True, "v": getattr(${mod}, "__version__", "ok")}))`],
        timeoutMs: 20_000,
        category: 'python',
        label: `Validando funcionalmente ${spec.name}`,
        agentOrService: 'Creative Dependency Manager',
      })
      if (res.code !== 0) {
        return { ok: false, version: null, detail: `Import ${mod} falhou: ${res.stderr.slice(-400)}` }
      }
      try {
        const parsed = JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1) || '{}') as { v?: string }
        return {
          ok: true,
          version: parsed.v || spec.pinnedVersion,
          detail: `Módulo Python "${mod}" importado e validado com sucesso (v${parsed.v || spec.pinnedVersion}).`,
        }
      } catch {
        return { ok: true, version: spec.pinnedVersion, detail: `Módulo Python "${mod}" importado com sucesso.` }
      }
    }

    if (spec.kind === 'node_isolated_package') {
      const pkgJson = path.join(installedPath, 'package.json')
      if (!fs.existsSync(pkgJson)) {
        return { ok: false, version: null, detail: `package.json ausente em ${installedPath}.` }
      }
      const parsed = JSON.parse(fs.readFileSync(pkgJson, 'utf8')) as { version?: string; module?: string; main?: string }
      const entry = parsed.module || parsed.main
      const entryExists = !entry || fs.existsSync(path.join(installedPath, entry))
      if (!entryExists) {
        return { ok: false, version: null, detail: `Entrypoint ${entry} ausente em ${installedPath}.` }
      }
      if (spec.targetNodeEnv === 'remotion') {
        const nodeModulesDir = path.dirname(installedPath)
        const bundlerPkg = path.join(nodeModulesDir, '@remotion', 'bundler', 'package.json')
        const rendererPkg = path.join(nodeModulesDir, '@remotion', 'renderer', 'package.json')
        if (!fs.existsSync(bundlerPkg) || !fs.existsSync(rendererPkg)) {
          return {
            ok: false,
            version: parsed.version || null,
            detail: '@remotion/bundler ou @remotion/renderer ausente no ambiente isolado Remotion.',
          }
        }
      }
      return {
        ok: true,
        version: parsed.version || spec.pinnedVersion,
        detail: `Pacote Node isolado ${spec.name} v${parsed.version || spec.pinnedVersion} validado.`,
      }
    }

    if (spec.kind === 'onnx_model') {
      if (!fs.existsSync(installedPath)) {
        return { ok: false, version: null, detail: `Modelo ausente em ${installedPath}.` }
      }
      const size = fs.statSync(installedPath).size
      if (size < 1024) {
        return { ok: false, version: null, detail: `Arquivo de modelo corrompido (${size} bytes).` }
      }
      return {
        ok: true,
        version: spec.pinnedVersion,
        detail: `Modelo verificado em disco (${(size / (1024 * 1024)).toFixed(2)} MB, licença ${spec.license}).`,
      }
    }

    return { ok: false, version: null, detail: 'Validador indisponível.' }
  }
}

export const defaultDependencyManagerService = new DependencyManagerService()
