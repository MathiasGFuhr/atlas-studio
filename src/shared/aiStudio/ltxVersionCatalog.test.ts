import { describe, expect, it } from 'vitest'
import {
  assertSupportedLtxPreset,
  getLtxVersionSpec,
  isLegacyRemovedLtx25Preset,
  listLtxVersionCatalog,
  listOperationalLtxVersions,
  resolveProductionLtxPreset,
} from './ltxVersionCatalog'

describe('ltxVersionCatalog — catálogo operacional LTX-2.3 (HQ-A, HQ-B, HQ-C DEV e Original, sem LTX-2.5)', () => {
  it('expõe os 4 presets LTX-2.3 preservando HQ-A (1600×896) como padrão e Original (1280×704) intacto', () => {
    const all = listLtxVersionCatalog()
    const op = listOperationalLtxVersions()
    expect(all.map((v) => v.preset)).toEqual(['ltx-2.3-hq-a', 'ltx-2.3-hq-b', 'ltx-2.3-hq-c', 'ltx-2.3'])
    expect(op.map((v) => v.preset)).toEqual(['ltx-2.3-hq-a', 'ltx-2.3-hq-b', 'ltx-2.3-hq-c', 'ltx-2.3'])

    const hqa = getLtxVersionSpec('ltx-2.3-hq-a')
    const hqb = getLtxVersionSpec('ltx-2.3-hq-b')
    const hqc = getLtxVersionSpec('ltx-2.3-hq-c')
    const orig = getLtxVersionSpec('ltx-2.3')
    expect(hqa.isDefault).toBe(true)
    expect(hqb.isDefault).toBe(false)
    expect(hqc.isDefault).toBe(false)
    expect(orig.isDefault).toBe(false)
    expect(hqa.workflowFile).toBe('ltx-2.3-hq-a-ia2v.api.json')
    expect(hqb.workflowFile).toBe('ltx-2.3-hq-b-ia2v.api.json')
    expect(hqc.workflowFile).toBe('ltx-2.3-hq-c-ia2v.api.json')
    expect(orig.workflowFile).toBe('ltx-2.3-ia2v.api.json')
    expect(hqa.resolutionLabel).toContain('1600×896')
    expect(hqb.resolutionLabel).toContain('1920×1088')
    expect(hqc.resolutionLabel).toContain('DEV 30 steps')
    expect(orig.resolutionLabel).toContain('1280×704')
    expect(hqa.minimumVramGb).toBe(32)
    expect(hqb.minimumVramGb).toBe(48)
    expect(hqc.minimumVramGb).toBe(48)
    expect(orig.minimumVramGb).toBe(24)
    expect(hqa.requiresGatedHfToken).toBe(false)
    expect(hqb.requiresGatedHfToken).toBe(false)
    expect(hqc.requiresGatedHfToken).toBe(false)
    expect(orig.requiresGatedHfToken).toBe(false)
    expect(hqa.modelsCount).toBe(5)
    expect(hqb.modelsCount).toBe(5)
    expect(hqc.modelsCount).toBe(5)
    expect(orig.modelsCount).toBe(5)
    expect(hqa.modelsTotalGib).toBeGreaterThan(35)
    expect(orig.modelsTotalGib).toBeGreaterThan(35)
    expect(hqa.noSilentFallback).toBe(true)
    expect(hqb.noSilentFallback).toBe(true)
    expect(hqc.noSilentFallback).toBe(true)
    expect(orig.noSilentFallback).toBe(true)
    expect(hqa.defaultVolumeName).toBe('AtlasStudio-LTX23')
    expect(hqb.defaultVolumeName).toBe('AtlasStudio-LTX23')
    expect(hqc.defaultVolumeName).toBe('AtlasStudio-LTX23')
    expect(orig.defaultVolumeName).toBe('AtlasStudio-LTX23')
  })

  it('valida estritamente a escolha, bloqueia LTX-2.5 em novas seleções e migra produções legadas sem perda', () => {
    expect(assertSupportedLtxPreset(undefined)).toBe('ltx-2.3-hq-a')
    expect(assertSupportedLtxPreset('ltx-2.3-hq-a')).toBe('ltx-2.3-hq-a')
    expect(assertSupportedLtxPreset('hq-a')).toBe('ltx-2.3-hq-a')
    expect(assertSupportedLtxPreset('ltx-2.3-hq-b')).toBe('ltx-2.3-hq-b')
    expect(assertSupportedLtxPreset('hq-b')).toBe('ltx-2.3-hq-b')
    expect(assertSupportedLtxPreset('ltx-2.3-hq-c')).toBe('ltx-2.3-hq-c')
    expect(assertSupportedLtxPreset('hq-c')).toBe('ltx-2.3-hq-c')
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
    expect(resolveProductionLtxPreset('ltx-2.3-hq-b')).toBe('ltx-2.3-hq-b')
    expect(resolveProductionLtxPreset('ltx-2.3-hq-c')).toBe('ltx-2.3-hq-c')
    expect(resolveProductionLtxPreset('ltx-2.3')).toBe('ltx-2.3')
    expect(resolveProductionLtxPreset(null)).toBe('ltx-2.3-hq-a')
  })
})
