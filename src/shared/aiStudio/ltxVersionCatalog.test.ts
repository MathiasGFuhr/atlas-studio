import { describe, expect, it } from 'vitest'
import {
  assertSupportedLtxPreset,
  getLtxVersionSpec,
  isLegacyRemovedLtx25Preset,
  listLtxVersionCatalog,
  listOperationalLtxVersions,
  resolveProductionLtxPreset,
} from './ltxVersionCatalog'

describe('ltxVersionCatalog — catálogo operacional LTX-2.3 HQ-A e LTX-2.3 Original (sem LTX-2.5)', () => {
  it('expõe exclusivamente os presets aprovados LTX-2.3 HQ-A (1600×896) e LTX-2.3 Original (1280×704)', () => {
    const all = listLtxVersionCatalog()
    const op = listOperationalLtxVersions()
    expect(all.map((v) => v.preset)).toEqual(['ltx-2.3-hq-a', 'ltx-2.3'])
    expect(op.map((v) => v.preset)).toEqual(['ltx-2.3-hq-a', 'ltx-2.3'])

    const hqa = getLtxVersionSpec('ltx-2.3-hq-a')
    const orig = getLtxVersionSpec('ltx-2.3')
    expect(hqa.isDefault).toBe(true)
    expect(orig.isDefault).toBe(false)
    expect(hqa.workflowFile).toBe('ltx-2.3-hq-a-ia2v.api.json')
    expect(orig.workflowFile).toBe('ltx-2.3-ia2v.api.json')
    expect(hqa.resolutionLabel).toContain('1600×896')
    expect(orig.resolutionLabel).toContain('1280×704')
    expect(hqa.minimumVramGb).toBe(32)
    expect(orig.minimumVramGb).toBe(24)
    expect(hqa.requiresGatedHfToken).toBe(false)
    expect(orig.requiresGatedHfToken).toBe(false)
    expect(hqa.modelsCount).toBe(5)
    expect(orig.modelsCount).toBe(5)
    expect(hqa.modelsTotalGib).toBeGreaterThan(35)
    expect(orig.modelsTotalGib).toBeGreaterThan(35)
    expect(hqa.noSilentFallback).toBe(true)
    expect(orig.noSilentFallback).toBe(true)
    expect(hqa.defaultVolumeName).toBe('AtlasStudio-LTX23')
    expect(orig.defaultVolumeName).toBe('AtlasStudio-LTX23')
  })

  it('valida estritamente a escolha, bloqueia LTX-2.5 em novas seleções e migra produções legadas sem perda', () => {
    expect(assertSupportedLtxPreset(undefined)).toBe('ltx-2.3-hq-a')
    expect(assertSupportedLtxPreset('ltx-2.3-hq-a')).toBe('ltx-2.3-hq-a')
    expect(assertSupportedLtxPreset('hq-a')).toBe('ltx-2.3-hq-a')
    expect(assertSupportedLtxPreset('ltx-2.3')).toBe('ltx-2.3')
    expect(assertSupportedLtxPreset('ltx23_rtx_pro_4500')).toBe('ltx-2.3')

    // LTX-2.5 foi removido: novas seleções são rejeitadas explicitamente
    expect(() => assertSupportedLtxPreset('ltx-2.5')).toThrow(/LTX_VERSION_REMOVED/)
    expect(() => assertSupportedLtxPreset('ltx25_blackwell')).toThrow(/LTX_VERSION_REMOVED/)
    expect(() => assertSupportedLtxPreset('ltx-9.9')).toThrow(/LTX_VERSION_INVALID/)

    // Leitura não-destrutiva de produções históricas salvas com ltx-2.5 → futuras gerações usam HQ-A
    expect(isLegacyRemovedLtx25Preset('ltx-2.5')).toBe(true)
    expect(isLegacyRemovedLtx25Preset('ltx-2.3-hq-a')).toBe(false)
    expect(resolveProductionLtxPreset('ltx-2.5')).toBe('ltx-2.3-hq-a')
    expect(resolveProductionLtxPreset('ltx-2.3')).toBe('ltx-2.3')
    expect(resolveProductionLtxPreset(null)).toBe('ltx-2.3-hq-a')
  })
})
