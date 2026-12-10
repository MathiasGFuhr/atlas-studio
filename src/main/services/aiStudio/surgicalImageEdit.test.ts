import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  decideSceneFrameRepairStrategy,
  type SceneFrameVisualQcReport,
} from './ReferenceVisualQcService'
import { FlowPilotHttpProvider } from '../flow/video/FlowPilotHttpProvider'

function makeQcReport(overrides: Partial<SceneFrameVisualQcReport> = {}): SceneFrameVisualQcReport {
  return {
    inspectedAt: new Date().toISOString(),
    sceneId: 'V01',
    sceneNumber: 1,
    sceneCategory: 'singer_with_band',
    inspectedVersion: 1,
    inspectedSha256: 'abc123',
    decision: 'rejected',
    overallScore: 76,
    artistDecharacterized: false,
    blocksLtx25: true,
    summary: 'Boa composição e cenário aprovados, mas há artefato pontual na mão esquerda.',
    rejectionReasons: ['Dedo extra na mão esquerda que segura o microfone'],
    checkedCriteria: [
      { category: 'facial_identity_hair_beard', applicable: true, passed: true, notes: 'Rosto preservado' },
      { category: 'tattoos_and_anatomy', applicable: true, passed: false, notes: 'Dedo extra na mão esquerda' },
      { category: 'wardrobe_continuity', applicable: true, passed: true, notes: 'Figurino ok' },
      { category: 'scenario_and_perspective', applicable: true, passed: true, notes: 'Cenário fiel' },
      { category: 'positioning_and_framing', applicable: true, passed: true, notes: 'Enquadramento correto' },
      { category: 'microphone_and_instruments', applicable: true, passed: true, notes: 'Microfone ok' },
      { category: 'artifacts_and_unwanted_characters', applicable: true, passed: true, notes: 'Sem artefatos extras' },
    ],
    inspectedBy: 'codex_multimodal_scene_qc',
    comparedReferences: [],
    ...overrides,
  }
}

describe('Fase 1 — Classificador determinístico de Reparo Cirúrgico no QC visual', () => {
  it('escolhe surgical_edit para defeito localizado com score >= 55 e composição aprovada', () => {
    const decision = decideSceneFrameRepairStrategy(makeQcReport())
    expect(decision.mode).toBe('surgical_edit')
    expect(decision.failedCategories).toEqual(['tattoos_and_anatomy'])
    expect(decision.targetRefKinds).toContain('singer')
    expect(decision.surgicalInstruction).toContain('Make ONLY these targeted localized fixes')
    expect(decision.surgicalInstruction).toContain('Dedo extra')
  })

  it('escolhe surgical_edit com targetRefKinds adequados para defeito de figurino ou microfone', () => {
    const decision = decideSceneFrameRepairStrategy(
      makeQcReport({
        overallScore: 72,
        rejectionReasons: ['Cor da camisa divergiu da Bíblia Visual', 'Cabo do microfone ausente'],
        checkedCriteria: [
          { category: 'wardrobe_continuity', applicable: true, passed: false, notes: 'Camisa errada' },
          { category: 'microphone_and_instruments', applicable: true, passed: false, notes: 'Microfone genérico' },
          { category: 'positioning_and_framing', applicable: true, passed: true, notes: 'Enquadramento ok' },
          { category: 'scenario_and_perspective', applicable: true, passed: true, notes: 'Palco ok' },
        ],
      }),
    )
    expect(decision.mode).toBe('surgical_edit')
    expect(decision.targetRefKinds).toEqual(expect.arrayContaining(['wardrobe', 'singer', 'microphone', 'instrument']))
  })

  it('força full_regenerate quando há falha estrutural de enquadramento (positioning_and_framing)', () => {
    const decision = decideSceneFrameRepairStrategy(
      makeQcReport({
        overallScore: 78,
        rejectionReasons: ['O limite inferior inclui o abdômen e chega à cintura em vez do peito para cima'],
        checkedCriteria: [
          { category: 'positioning_and_framing', applicable: true, passed: false, notes: 'Enquadramento aberto demais' },
          { category: 'facial_identity_hair_beard', applicable: true, passed: true, notes: 'Rosto ok' },
        ],
      }),
    )
    expect(decision.mode).toBe('full_regenerate')
    expect(decision.structuralBlockers.some((b) => b.includes('positioning_and_framing'))).toBe(true)
    expect(decision.surgicalInstruction).toBeNull()
  })

  it('força full_regenerate quando score < 55 ou stageAndConcertIntegrityGate falha', () => {
    const lowScore = decideSceneFrameRepairStrategy(makeQcReport({ overallScore: 48 }))
    expect(lowScore.mode).toBe('full_regenerate')
    expect(lowScore.reason).toBe('low_score:48')

    const stageFail = decideSceneFrameRepairStrategy(
      makeQcReport({
        overallScore: 70,
        stageAndConcertIntegrityGate: {
          passed: false,
          unmannedInstrumentsOrEmptyStageDetected: true,
          missingBandInStageVocalBackground: true,
          emptyStadiumOrMissingLiveAudienceDetected: false,
          reasons: ['Palco vazio atrás do cantor'],
          recommendedPromptFix: null,
        },
      }),
    )
    expect(stageFail.mode).toBe('full_regenerate')
    expect(stageFail.structuralBlockers).toContain('stage_and_concert_integrity_gate_failed')
  })
})

describe('Fase 1 — FlowPilotHttpProvider.submitImageEdit e capabilities.supportsImageEdit', () => {
  it('mapeia supportsImageEdit de /health e envia POST /media/edit com maxCredits=0', async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = []
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      const method = init?.method ?? 'GET'
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      calls.push({ url: u, method, body })

      if (u.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            ok: true,
            version: '0.1.5',
            atlasConcurrency: {
              maxConcurrency: 4,
              sameProjectImageConcurrency: 4,
              supportsImageEdit: true,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (u.endsWith('/config')) {
        return new Response(JSON.stringify({ acceptUploadRights: false }), { status: 200 })
      }
      if (u.endsWith('/models')) {
        return new Response(JSON.stringify([{ name: 'Nano Banana 2.1', kind: 'image', credits: 0 }]), { status: 200 })
      }
      if (u.endsWith('/credits')) {
        return new Response(JSON.stringify({ monthTotal: 0, maxCreditsPerJob: 0, monthlyCreditLimit: 1000, remaining: 1000 }), { status: 200 })
      }
      if (u.endsWith('/media/edit') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'job-edit-001', status: 'queued' }), { status: 201 })
      }
      return new Response('{}', { status: 200 })
    })

    const provider = new FlowPilotHttpProvider(
      () => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: 'test-token-1234',
      }),
      { fetchImpl: fetchMock as unknown as typeof fetch },
    )

    const caps = await provider.capabilities({ forceRefresh: true, probeMode: 'quick', skipProjects: true })
    expect(caps.supportsImageEdit).toBe(true)
    expect(caps.sameProjectImageConcurrency).toBe(4)

    const sub = await provider.submitImageEdit({
      idempotencyKey: 'edit-req-1',
      projectId: 'proj-1',
      batchId: 'run-1',
      sceneId: 'V01',
      sceneNumber: 1,
      flowProjectId: 'flow-proj-uuid',
      sourceMediaId: 'media-uuid-123',
      prompt: 'Fix left hand fingers only',
      references: [],
      settings: {
        imageModel: 'Nano Banana 2.1',
        videoModel: null,
        durationSec: null,
        aspectRatio: '16:9',
        resolution: null,
        imageVariants: 1,
        priority: null,
        maxCreditsPerJob: 0,
      },
      maxCreditsPerJob: 0,
      uploadRightsConsented: false,
    })

    expect(sub.externalJobId).toBe('job-edit-001')
    expect(sub.resolvedFlowProjectId).toBe('flow-proj-uuid')
    const editCall = calls.find((c) => c.url.endsWith('/media/edit'))
    expect(editCall).toBeDefined()
    expect(editCall?.body).toMatchObject({
      project: 'flow-proj-uuid',
      mediaId: 'media-uuid-123',
      prompt: 'Fix left hand fingers only',
      upscale: 'original',
      maxCredits: 0,
      model: 'Nano Banana 2.1',
    })
  })

  it('downloadExistingMedia usa pasta temporária isolada em os.tmpdir() e não deixa cópias órfãs na pasta de destino', async () => {
    const destDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-dest-clean-'))
    const destPath = path.join(destDir, 'V01_frame_v1.png')
    let sentOutDir = ''
    let orphanWrittenPath = ''
    const pngBuf = Buffer.alloc(24_000, 0x33)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngBuf, 0)
    pngBuf.writeUInt32BE(13, 8)
    pngBuf.write('IHDR', 12, 'ascii')
    pngBuf.writeUInt32BE(5376, 16)
    pngBuf.writeUInt32BE(2944, 20)

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/media/download')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { outDir?: string }
        sentOutDir = String(body.outDir || '')
        orphanWrittenPath = path.join(sentOutDir, 'Atlas AI Studio-media-abc123.png')
        fs.writeFileSync(orphanWrittenPath, pngBuf)
        return new Response(JSON.stringify({ path: orphanWrittenPath, type: 'image' }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    })

    const provider = new FlowPilotHttpProvider(
      () => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: 'test-token-1234',
      }),
      { fetchImpl: fetchMock as unknown as typeof fetch },
    )

    try {
      const res = await provider.downloadExistingMedia('abc123', 'proj-1', destPath, undefined)
      expect(res.filePath).toBe(destPath)
      expect(fs.existsSync(destPath)).toBe(true)
      expect(path.resolve(sentOutDir)).not.toBe(path.resolve(destDir))
      expect(fs.existsSync(sentOutDir)).toBe(false)
      expect(fs.readdirSync(destDir)).toEqual(['V01_frame_v1.png'])
    } finally {
      fs.rmSync(destDir, { recursive: true, force: true })
    }
  })
})
