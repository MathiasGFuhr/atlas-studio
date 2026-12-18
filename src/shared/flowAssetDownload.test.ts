import { describe, expect, it } from 'vitest'
import { buildFlowDownloadChoices, commonFlowDownloadChoices, identifyFlowDownloadPlan, identifyMediaDownloadQuality, resolveFlowDownloadPlan } from './flowAssetDownload'

describe('Downloads Flow por modelo, resolução original e plano', () => {
  const image = { kind: 'image' as const, model: 'Nano Banana 3', savedQuality: '2k' as const, nativeQuality: '2k' as const, remoteAvailable: true }
  it('oferece 8K somente no Nano Banana 3 nativo 2K com Ultra', () => {
    expect(buildFlowDownloadChoices({ ...image, plan: 'ultra' }).map((c) => c.quality)).toEqual(['saved', '2k', '4k', '8k'])
    expect(buildFlowDownloadChoices({ ...image, plan: 'pro' }).map((c) => c.quality)).toEqual(['saved', '2k'])
    expect(buildFlowDownloadChoices({ ...image, model: 'Nano Banana 2.1', plan: 'ultra' }).map((c) => c.quality)).not.toContain('8k')
    expect(buildFlowDownloadChoices({ ...image, savedQuality: '1k', nativeQuality: '1k', plan: 'ultra' }).map((c) => c.quality)).toEqual(['saved', '1k', '2k', '4k'])
    expect(buildFlowDownloadChoices({ ...image, nativeQuality: null, plan: 'ultra' }).map((c) => c.quality)).not.toContain('8k')
  })
  it('preserva o arquivo local sem plano e só oferece upscale verificado por plano', () => {
    expect(identifyFlowDownloadPlan('Google AI Ultra')).toBe('ultra')
    expect(identifyFlowDownloadPlan('Google AI Pro')).toBe('pro')
    expect(identifyFlowDownloadPlan('não informado')).toBe('unknown')
    expect(buildFlowDownloadChoices({ ...image, savedQuality: '1k', nativeQuality: '1k', plan: 'unknown' }).map((c) => c.quality)).toEqual(['saved', '1k', '2k'])
    expect(buildFlowDownloadChoices({ ...image, savedQuality: '4k', nativeQuality: null, remoteAvailable: false, plan: 'free' }).map((c) => c.quality)).toEqual(['saved', '4k'])
  })
  it('usa Ultra informado pelo usuário somente se o plano do provedor for desconhecido', () => {
    expect(resolveFlowDownloadPlan(null, 'ultra')).toMatchObject({ plan: 'ultra', planSource: 'declared' })
    expect(resolveFlowDownloadPlan('Unknown', 'ultra')).toMatchObject({ plan: 'ultra', planSource: 'declared' })
    expect(resolveFlowDownloadPlan('Google AI Pro', 'ultra')).toMatchObject({ plan: 'pro', planSource: 'provider' })
    expect(resolveFlowDownloadPlan(null, null)).toMatchObject({ plan: 'unknown', planSource: 'unknown' })
  })
  it('mede a resolução da mídia e solicita confirmação de créditos no upscale de vídeo', () => {
    expect(identifyMediaDownloadQuality('image', 1376, 768)).toBe('1k')
    expect(identifyMediaDownloadQuality('image', 2752, 1536)).toBe('2k')
    expect(identifyMediaDownloadQuality('image', 8192, 4608)).toBe('8k')
    expect(identifyMediaDownloadQuality('video', 1080, 1920)).toBe('1080p')
    expect(identifyMediaDownloadQuality('video', 3840, 2160)).toBe('4k')
    const video = { kind: 'video' as const, model: 'Omni Flash 1.2', savedQuality: '360p' as const, nativeQuality: '360p' as const, remoteAvailable: true }
    const pro = buildFlowDownloadChoices({ ...video, plan: 'pro' })
    expect(pro.map((c) => c.quality)).toEqual(['saved', '360p', '720p', '1080p'])
    expect(pro.filter((c) => c.remoteQuality).every((c) => c.requiresCreditConfirmation)).toBe(true)
    expect(buildFlowDownloadChoices({ ...video, plan: 'ultra' }).some((c) => c.quality === '4k' && c.requiresCreditConfirmation)).toBe(true)
    expect(buildFlowDownloadChoices({ ...video, plan: 'free' }).map((c) => c.quality)).toEqual(['saved', '360p'])
  })
  it('mostra somente tamanhos comuns em um lote de modelos diferentes', () => {
    const base = { kind: 'image' as const, model: 'Nano Banana', resolution: null, destinationFolder: '/project', existingFiles: [] }
    const choices = commonFlowDownloadChoices([
      { ...base, assetId: 'a', sceneNumber: 1, choices: buildFlowDownloadChoices({ ...image, plan: 'ultra' }) },
      { ...base, assetId: 'b', sceneNumber: 2, choices: buildFlowDownloadChoices({ ...image, nativeQuality: '1k', savedQuality: '1k', plan: 'ultra' }) },
    ], 'image')
    expect(choices.map((c) => c.quality)).toEqual(['saved', '2k', '4k'])
  })
})
