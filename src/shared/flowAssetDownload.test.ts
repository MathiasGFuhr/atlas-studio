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

import type { FlowVideoBatch, FlowVideoScene, FlowPilotCreditsSummary } from './flowVideo'
import { canRequestFlow4k, getBulkFlowImageSelections, getRemainingFlowImageSelections, type FlowDownloadTask } from './flowAssetDownload'

describe('Download de todas as imagens em 4K', () => {
  const scene = (patch: Partial<FlowVideoScene> = {}): FlowVideoScene => ({
    id: 's1', mode: 'image_only', status: 'completed', activeJobId: null, jobs: [],
    selectedImageAssetId: 'a1',
    assets: [{ id: 'a1', kind: 'generated_image', approvalStatus: 'pending' }],
    ...patch,
  } as FlowVideoScene)
  const batch = (...scenes: FlowVideoScene[]) => ({ scenes } as FlowVideoBatch)
  const credits = (planName: string) => ({ planName } as FlowPilotCreditsSummary)

  it('respeita o plano detectado em vez de confiar em Ultra declarado', () => {
    expect(canRequestFlow4k(credits('Google AI Pro'), 'ultra')).toBe(false)
    expect(canRequestFlow4k(credits('Google AI Ultra'), 'pro')).toBe(true)
    expect(canRequestFlow4k(null, 'ultra')).toBe(true)
    expect(canRequestFlow4k(null, null)).toBe(false)
  })

  it('coleta versões escolhidas, incluindo prévias que precisam de aprovação explícita', () => {
    expect(getBulkFlowImageSelections(batch(scene(), scene({ id: 'video', mode: 'direct_video' })))).toEqual([{ sceneId: 's1', assetId: 'a1', pending: true }])
    expect(getBulkFlowImageSelections(batch(scene({ status: 'waiting_image_approval' })))).not.toBeNull()
  })

  it('espera todas as cenas de imagem e bloqueia seleções rejeitadas ou variantes ativas', () => {
    expect(getBulkFlowImageSelections(batch(scene(), scene({ status: 'generating_image' })))).toBeNull()
    expect(getBulkFlowImageSelections(batch(scene({ status: 'failed' })))).toBeNull()
    expect(getBulkFlowImageSelections(batch(scene({ activeJobId: 'j1' })))).toBeNull()
    expect(getBulkFlowImageSelections(batch(scene({ selectedImageAssetId: 'missing' })))).toBeNull()
    expect(getBulkFlowImageSelections(batch(scene({ assets: [{ id: 'a1', kind: 'generated_image', approvalStatus: 'rejected' }] as FlowVideoScene['assets'] })))).toBeNull()
    expect(getBulkFlowImageSelections(batch(scene({ mode: 'direct_video' })))).toBeNull()
  })
})

describe('Baixar somente imagens restantes', () => {
  const scene = (number: number, approvalStatus: 'approved' | 'pending' | 'rejected' = 'approved', metadata: Record<string, unknown> = {}, patch: Partial<FlowVideoScene> = {}): FlowVideoScene => ({
    id: 's' + number, projectId: 'p', sceneNumber: number, mode: 'image_only', status: 'completed', activeJobId: null, jobs: [],
    selectedImageAssetId: 'a' + number,
    assets: [{ id: 'a' + number, projectId: 'p', kind: 'generated_image', approvalStatus, metadata }],
    ...patch,
  } as FlowVideoScene)
  const task = (n: number, status: FlowDownloadTask['status'], patch: Partial<FlowDownloadTask> = {}): FlowDownloadTask => ({
    id: 't' + n, projectId: 'p', assetId: 'a' + n, sceneNumber: n, kind: 'image', quality: '4k', status,
    filePath: status === 'completed' ? '/project/' + n + '.png' : null, error: null, ...patch,
  })
  it('permite baixar prontas e prévias selecionadas sem aguardar as demais; exclui baixadas, ativas e rejeitadas', () => {
    const batch = { scenes: [
      scene(1, 'approved', { previewOnly: false }), scene(2, 'pending', { previewOnly: true }),
      scene(3), scene(4), scene(5, 'rejected'), scene(6, 'approved', {}, { status: 'generating_image' }),
      scene(7), scene(8, 'approved', {}, { mode: 'direct_video' }), scene(9, 'approved', { finalDownloadedAt: '2026-12-18' }),
      scene(10, 'approved', {}, { selectedImageAssetId: null }), scene(11),
    ] } as FlowVideoBatch
    expect(getRemainingFlowImageSelections(batch, [task(3, 'completed'), task(4, 'queued', { assetId: 'older-version' }), task(7, 'failed'), task(11, 'running', { projectId: 'other' })])).toEqual([
      { sceneId: 's2', assetId: 'a2', pending: true }, { sceneId: 's7', assetId: 'a7', pending: false }, { sceneId: 's11', assetId: 'a11', pending: false },
    ])
  })
  it('uma tentativa posterior com falha não transforma uma imagem já baixada em restante', () => {
    expect(getRemainingFlowImageSelections({ scenes: [scene(1)] } as FlowVideoBatch, [task(1, 'failed'), task(1, 'completed')])).toEqual([])
    expect(getRemainingFlowImageSelections(null)).toEqual([])
  })
})
