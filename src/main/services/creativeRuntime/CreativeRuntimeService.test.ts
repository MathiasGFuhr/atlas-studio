import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  evaluateLicensePolicy,
  evaluateUnknownToolProposal,
} from '../../../shared/creativeRuntime/types'
import { createBaseCreativeResourceCatalog } from '../../../shared/creativeRuntime/catalog'
import { CreativeRuntimeService } from './CreativeRuntimeService'
import { resolveProductionCreativeWorkspace } from './runtimePaths'

const tempDirs: string[] = []

function makeTempRuntimeHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-creative-runtime-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Fase 1 — Atlas Creative Runtime Core, Manifestos e Política de Licenças', () => {
  it('rejeita licenças comerciais incompatíveis (AGPLv3, CC-BY-NC), aprova Remotion em ambiente isolado e exige child_process para GPLv3', () => {
    expect(evaluateLicensePolicy('MIT', 'in_process')).toBe('approved_commercial')
    expect(evaluateLicensePolicy('Apache-2.0', 'isolated_venv')).toBe('approved_commercial')
    expect(evaluateLicensePolicy('SIL OFL 1.1', 'asset')).toBe('approved_commercial')
    expect(evaluateLicensePolicy('Remotion License', 'isolated_node_env')).toBe('approved_commercial')
    expect(evaluateLicensePolicy('GPL-3.0-or-later', 'child_process')).toBe('approved_child_process')
    expect(evaluateLicensePolicy('GPL-3.0-or-later', 'in_process')).toBe('forbidden')
    expect(evaluateLicensePolicy('GNU AGPLv3', 'child_process')).toBe('forbidden')
    expect(evaluateLicensePolicy('CC-BY-NC-4.0', 'isolated_venv')).toBe('restricted_non_commercial')
    expect(evaluateLicensePolicy('CC-BY-4.0', 'asset')).toBe('conditional_attribution')
  })

  it('nunca concede permissões automaticamente para ferramentas desconhecidas e bloqueia políticas inseguras', () => {
    const safeProposal = evaluateUnknownToolProposal({
      name: 'custom-color-lut-helper',
      version: '1.2.0',
      officialOrigin: 'https://github.com/example/custom-color-lut-helper',
      license: 'MIT',
      runtimeBoundary: 'isolated_venv',
      dependencies: ['numpy==2.1.0'],
      requestedPermissions: ['read_project_assets', 'write_production_outputs'],
      capabilities: ['lut_generation'],
    })
    expect(safeProposal.approvedForAutoGrant).toBe(false)
    expect(safeProposal.eligibleForUserApproval).toBe(true)
    expect(safeProposal.blockers).toEqual([])

    const blockedProposal = evaluateUnknownToolProposal({
      name: 'essentia-agpl-wrapper',
      version: 'latest',
      officialOrigin: 'http://untrusted.example/tool',
      license: 'GNU AGPLv3',
      runtimeBoundary: 'in_process',
      dependencies: [],
      requestedPermissions: ['spawn_isolated_worker'],
      capabilities: ['execute_ffmpeg'],
      requiresAdminPrivileges: true,
      modifiesGlobalPath: true,
    })
    expect(blockedProposal.approvedForAutoGrant).toBe(false)
    expect(blockedProposal.eligibleForUserApproval).toBe(false)
    expect(blockedProposal.riskLevel).toBe('blocked')
    expect(blockedProposal.blockers.length).toBeGreaterThanOrEqual(5)
  })

  it('garante catálogo completo com manifestos válidos e sem licenças proibidas', () => {
    const catalog = createBaseCreativeResourceCatalog()
    expect(catalog.length).toBeGreaterThanOrEqual(18)

    for (const item of catalog) {
      expect(item.id).toBeTruthy()
      expect(item.name).toBeTruthy()
      expect(item.version).toBeTruthy()
      expect(item.officialOrigin.startsWith('https://')).toBe(true)
      expect(item.capabilities.length).toBeGreaterThan(0)
      expect(item.licensePolicy).not.toBe('forbidden')
      expect(item.licensePolicy).not.toBe('restricted_non_commercial')
    }

    const depth = catalog.find((c) => c.id === 'depth-anything-v2-small')
    expect(depth?.license).toBe('Apache-2.0')
    expect(depth?.licensePolicy).toBe('approved_commercial')
  })

  it('gera snapshot dinâmico isolado, persiste validações atomicamente e filtra capacidades', () => {
    const home = makeTempRuntimeHome()
    const service = new CreativeRuntimeService({ runtimeHomeOverride: home })

    const snap = service.getSnapshot({ skipExternalProbes: true, persistRegistry: true })
    expect(snap.runtimeHome).toBe(home)
    expect(fs.existsSync(snap.paths.envsDir)).toBe(true)
    expect(fs.existsSync(snap.paths.modelsDir)).toBe(true)
    expect(fs.existsSync(snap.paths.fontsDir)).toBe(true)
    expect(snap.summary.totalResources).toBe(snap.resources.length)

    // Registra validação real e confirma persistência
    service.recordValidationResult({
      resourceId: 'ffmpeg-static',
      installedVersion: '6.1.1',
      installedPath: 'C:\\mock\\ffmpeg.exe',
      validationState: 'validated',
      lastValidatedAt: '2026-12-03T10:20:00.000Z',
      lastValidationDetail: 'Validado em teste unitário.',
      sha256: 'abc123',
    })
    expect(fs.existsSync(snap.paths.registryStateFile)).toBe(true)

    const refreshed = service.getSnapshot({ skipExternalProbes: true, forceRefresh: true })
    const ff = refreshed.resources.find((r) => r.id === 'ffmpeg-static')
    expect(ff?.sha256).toBe('abc123')
    expect(ff?.lastValidatedAt).toBe('2026-12-03T10:20:00.000Z')

    const alphaTools = service.discoverResources({ capability: 'alpha' }, { skipExternalProbes: true })
    expect(alphaTools.some((t) => t.id === 'ffmpeg-static')).toBe(true)
    expect(alphaTools.some((t) => t.id === 'hyperframes')).toBe(true)
  })

  it('isola workspaces por produção sem permitir escape de diretório', () => {
    const home = makeTempRuntimeHome()
    const service = new CreativeRuntimeService({ runtimeHomeOverride: home })
    const paths = service.ensureLayout()

    const wsA = resolveProductionCreativeWorkspace(paths, 'prod-A', 'run-01')
    const wsB = resolveProductionCreativeWorkspace(paths, '../../etc/passwd', '../escape')
    expect(wsA.startsWith(paths.workspacesDir)).toBe(true)
    expect(wsB.startsWith(paths.workspacesDir)).toBe(true)
    expect(wsA).not.toBe(wsB)
  })
})
