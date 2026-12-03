import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  auditSandboxScriptSafety,
  buildSanitizedChildEnv,
  validateSandboxPathAccess,
} from '../../../shared/creativeRuntime/sandboxAndDeps'
import { CreativeRuntimeService } from './CreativeRuntimeService'
import { CreativeSandboxService } from './CreativeSandboxService'
import { DependencyManagerService } from './DependencyManagerService'
import { CreativeJobQueueService } from './CreativeJobQueueService'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Fase 2 — Creative Sandbox, Dependency Manager Compartilhado e Persistent Jobs', () => {
  it('bloqueia acesso fora da produção, código-fonte do Atlas, arquivos .env e outros projetos', () => {
    const runtimeHome = makeTempDir('atlas-sbx-runtime-')
    const repoMock = makeTempDir('atlas-sbx-repo-')
    fs.mkdirSync(path.join(repoMock, 'src'), { recursive: true })
    const prodAMedia = makeTempDir('atlas-sbx-prodA-')
    const prodBMedia = makeTempDir('atlas-sbx-prodB-')

    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const sandbox = new CreativeSandboxService(runtime)
    const policy = sandbox.createProductionSandbox({
      projectId: 'proj-A',
      runId: 'run-1',
      authorizedProjectMediaRoots: [prodAMedia],
      atlasRepoRoot: repoMock,
      runtimeHomeOverride: runtimeHome,
    })

    // Leitura autorizada na própria produção
    expect(validateSandboxPathAccess(path.join(prodAMedia, 'cena01.mp4'), 'read', policy).allowed).toBe(true)
    // Escrita autorizada no workspace da própria produção
    expect(validateSandboxPathAccess(path.join(policy.tempDir, 'preview.mp4'), 'write', policy).allowed).toBe(true)

    // Bloqueios de segurança obrigatórios
    expect(validateSandboxPathAccess(path.join(repoMock, 'src', 'index.ts'), 'write', policy).allowed).toBe(false)
    expect(validateSandboxPathAccess(path.join(repoMock, 'src', 'index.ts'), 'read', policy).allowed).toBe(false)
    expect(validateSandboxPathAccess(path.join(prodBMedia, 'secret.mp4'), 'read', policy).allowed).toBe(false)
    expect(validateSandboxPathAccess(path.join(prodAMedia, '.env'), 'read', policy).allowed).toBe(false)
    expect(validateSandboxPathAccess(path.join(prodAMedia, 'atlas-studio.db'), 'read', policy).allowed).toBe(false)
    expect(validateSandboxPathAccess(path.join(policy.tempDir, '..', '..', '..', 'escape.txt'), 'write', policy).allowed).toBe(false)
  })

  it('remove 100% das credenciais e API keys no ambiente de processos filhos e bloqueia rede', () => {
    const tempDir = makeTempDir('atlas-sbx-env-')
    const env = buildSanitizedChildEnv(
      {
        PATH: 'C:\\Windows\\System32',
        ANTHROPIC_API_KEY: 'sk-ant-secret',
        OPENAI_API_KEY: 'sk-openai-secret',
        RUNPOD_API_KEY: 'rpa-secret',
        SUPABASE_SERVICE_ROLE_KEY: 'supa-secret',
        PEXELS_API_KEY: 'pexels-secret',
        MY_PRIVATE_TOKEN: 'tok-123',
      },
      { tempDir, allowNetwork: false },
    )

    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.OPENAI_API_KEY).toBeUndefined()
    expect(env.RUNPOD_API_KEY).toBeUndefined()
    expect(env.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined()
    expect(env.PEXELS_API_KEY).toBeUndefined()
    expect(env.MY_PRIVATE_TOKEN).toBeUndefined()
    expect(env.TEMP).toBe(tempDir)
    expect(env.HTTP_PROXY).toBe('http://127.0.0.1:0')
    expect(env.HF_HUB_OFFLINE).toBe('1')
    expect(env.ATLAS_CREATIVE_SANDBOX).toBe('1')
  })

  it('bloqueia código criativo inseguro e executa geradores JS determinísticos em VM isolada', () => {
    expect(auditSandboxScriptSafety('python', 'import subprocess\nsubprocess.run(["calc"])').safe).toBe(false)
    expect(auditSandboxScriptSafety('python', 'import os\nprint(os.environ)').safe).toBe(false)
    expect(auditSandboxScriptSafety('javascript', 'const fs = require("fs"); fs.readFileSync("/etc/passwd")').safe).toBe(false)
    expect(auditSandboxScriptSafety('python', 'import cv2, numpy as np\nimg = np.zeros((10,10,3))').safe).toBe(true)

    const sandbox = new CreativeSandboxService()
    const okRes = sandbox.runSandboxedJsGenerator<{ frames: number[] }>({
      code: 'const out = []; for (let i = 0; i < params.n; i++) out.push(Math.round(i * 10)); return { frames: out };',
      params: { n: 4 },
    })
    expect(okRes.ok).toBe(true)
    if (okRes.ok) {
      expect(okRes.value.frames).toEqual([0, 10, 20, 30])
    }

    const blockedRes = sandbox.runSandboxedJsGenerator({
      code: 'return process.env;',
    })
    expect(blockedRes.ok).toBe(false)
  })

  it('instala dependência aprovada UMA única vez e reutiliza entre 10 produções concorrentes sem duplicar', async () => {
    const runtimeHome = makeTempDir('atlas-dep-runtime-')
    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    let installCalls = 0

    const deps = new DependencyManagerService({
      runtimeService: runtime,
      hooks: {
        customInstaller: async (spec, targetDir) => {
          installCalls += 1
          await new Promise((r) => setTimeout(r, 40))
          const fakePkgDir = path.join(targetDir, 'node_modules', spec.importProbeName || spec.id)
          fs.mkdirSync(fakePkgDir, { recursive: true })
          fs.writeFileSync(
            path.join(fakePkgDir, 'package.json'),
            JSON.stringify({ name: spec.importProbeName, version: spec.pinnedVersion }),
            'utf8',
          )
          return { version: spec.pinnedVersion, installedPath: fakePkgDir }
        },
        customValidator: async (spec, installedPath) => ({
          ok: fs.existsSync(installedPath),
          version: spec.pinnedVersion,
          detail: `Validado ${spec.name}`,
        }),
      },
    })

    // 10 produções solicitam Three.js simultaneamente -> single-flight instala só 1 vez!
    const concurrentResults = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        deps.prepareDependency({
          dependencyId: 'three-webgl-shaders',
          projectId: `prod-${idx + 1}`,
          runId: `run-${idx + 1}`,
          runtimeHomeOverride: runtimeHome,
        }),
      ),
    )

    expect(installCalls).toBe(1)
    expect(concurrentResults.every((r) => r.ok && r.validationPassed)).toBe(true)
    const uniqueWorkspaces = new Set(concurrentResults.map((r) => r.productionWorkspacePath))
    expect(uniqueWorkspaces.size).toBe(10)

    // 11ª produção reutiliza instalação já presente em disco (zero reinstalação)
    const eleventh = await deps.prepareDependency({
      dependencyId: 'three-webgl-shaders',
      projectId: 'prod-11',
      runId: 'run-11',
      runtimeHomeOverride: runtimeHome,
    })
    expect(installCalls).toBe(1)
    expect(eleventh.ok).toBe(true)
    expect(eleventh.reusedExisting).toBe(true)

    // Ferramenta desconhecida é rejeitada sem permissão automática
    const unknown = await deps.prepareDependency({
      dependencyId: 'unknown-random-tool',
      projectId: 'prod-11',
      runtimeHomeOverride: runtimeHome,
    })
    expect(unknown.ok).toBe(false)
    expect(unknown.error).toBe('UNKNOWN_DEPENDENCY_APPROVAL_REQUIRED')
  })

  it('persiste, cancela e recupera jobs criativos interrompidos com isolamento por produção', async () => {
    const runtimeHome = makeTempDir('atlas-jobs-runtime-')
    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const jobs = new CreativeJobQueueService(runtime)

    // Job concluído com sucesso
    const { job: okJob } = await jobs.runTrackedJob({
      projectId: 'proj-1',
      runId: 'run-a',
      toolId: 'hyperframes',
      label: 'Render abertura',
      runtimeHomeOverride: runtimeHome,
      execute: async ({ reportProgress }) => {
        reportProgress(50, 'Renderizando frames')
        return { outputSummary: { frames: 90 }, outputArtifactPaths: ['D:\\fake\\intro.webm'] }
      },
    })
    expect(okJob.status).toBe('completed')
    expect(okJob.progressPercent).toBe(100)

    // Job falho em proj-2 não interfere em proj-1
    const { job: failJob } = await jobs.runTrackedJob({
      projectId: 'proj-2',
      runId: 'run-b',
      toolId: 'blender-headless',
      label: 'Cena 3D falhando',
      runtimeHomeOverride: runtimeHome,
      execute: async () => {
        throw new Error('Erro simulado isolado')
      },
    })
    expect(failJob.status).toBe('failed')
    expect(jobs.getJob(okJob.jobId, runtimeHome)?.status).toBe('completed')

    // Simula job órfão de crash anterior e recupera no boot
    const orphan = jobs.createJob({
      projectId: 'proj-3',
      runId: 'run-c',
      toolId: 'depth-anything-v2-small',
      label: 'Profundidade órfã',
      runtimeHomeOverride: runtimeHome,
    })
    jobs.updateJob(orphan.jobId, { status: 'running', progressPercent: 40 }, runtimeHome)
    const recovered = jobs.recoverInterruptedJobs(runtimeHome)
    expect(recovered.some((r) => r.jobId === orphan.jobId && r.status === 'interrupted')).toBe(true)
  })
})
