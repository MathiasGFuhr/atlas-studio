import { describe, expect, it } from 'vitest'
import {
  assertSupportedLtxPreset,
  getLtxVersionSpec,
  listLtxVersionCatalog,
  listOperationalLtxVersions,
} from './ltxVersionCatalog'

describe('ltxVersionCatalog — seleção individual LTX-2.3 vs LTX-2.5 por produção', () => {
  it('expõe LTX-2.5 e LTX-2.3 operacionalmente disponíveis com workflows, modelos, Docker e requisitos próprios', () => {
    const all = listLtxVersionCatalog()
    const op = listOperationalLtxVersions()
    expect(all.map((v) => v.preset)).toEqual(['ltx-2.5', 'ltx-2.3'])
    expect(op.map((v) => v.preset)).toEqual(['ltx-2.5', 'ltx-2.3'])

    const v25 = getLtxVersionSpec('ltx-2.5')
    const v23 = getLtxVersionSpec('ltx-2.3')
    expect(v25.isDefault).toBe(true)
    expect(v23.isDefault).toBe(false)
    expect(v25.workflowFile).toBe('ltx-2.5-ia2v.api.json')
    expect(v23.workflowFile).toBe('ltx-2.3-ia2v.api.json')
    expect(v25.dockerImage).not.toBe(v23.dockerImage)
    expect(v25.requiresGatedHfToken).toBe(true)
    expect(v23.requiresGatedHfToken).toBe(false)
    expect(v25.modelsCount).toBe(6)
    expect(v23.modelsCount).toBe(5)
    expect(v25.modelsTotalGib).toBeGreaterThan(35)
    expect(v23.modelsTotalGib).toBeGreaterThan(35)
    expect(v25.noSilentFallback).toBe(true)
    expect(v23.noSilentFallback).toBe(true)
  })

  it('valida estritamente a escolha sem fallback silencioso para versões inválidas', () => {
    expect(assertSupportedLtxPreset(undefined)).toBe('ltx-2.5')
    expect(assertSupportedLtxPreset('ltx-2.5')).toBe('ltx-2.5')
    expect(assertSupportedLtxPreset('ltx-2.3')).toBe('ltx-2.3')
    expect(assertSupportedLtxPreset('ltx23_rtx_pro_4500')).toBe('ltx-2.3')
    expect(assertSupportedLtxPreset('ltx25_blackwell')).toBe('ltx-2.5')
    expect(() => assertSupportedLtxPreset('ltx-9.9')).toThrow(/LTX_VERSION_INVALID/)
  })
})
