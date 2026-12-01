import { describe, expect, it } from 'vitest'
import {
  LIPSYNC_QC_ACTIVE_PROFILE,
  classifyLipSyncMeasurement,
  detectVocalActivity,
  lipSyncBlocksArtisticApproval,
  lipSyncQcCacheKey,
  lipSyncQcProfileForModel,
  type LipSyncQcCalibrationProfile,
  type LipSyncWorkerOutput,
} from './lipSyncQc'

// Dados SINTÉTICOS: validam a lógica de classificação, não a precisão do avaliador (essa vem da calibração real).

const CALIBRATED: LipSyncQcCalibrationProfile = {
  ...LIPSYNC_QC_ACTIVE_PROFILE,
  id: 'test-calibrated',
  calibratedAtIso: '2026-11-30T00:00:00.000Z',
  enforcementValidated: true,
}
const UNCALIBRATED: LipSyncQcCalibrationProfile = { ...CALIBRATED, id: 'test-uncal', calibratedAtIso: null, enforcementValidated: false }
const T = CALIBRATED.thresholds
const OFFSETS = Array.from({ length: 31 }, (_, i) => i - 15)

function curve(peakOffset: number | null, peak = 0.55, floor = 0.2): number[] {
  return OFFSETS.map((d) => (peakOffset == null ? floor + 0.01 * Math.sin(d) : floor + (peak - floor) * Math.exp(-((d - peakOffset) ** 2) / 4)))
}

function makeOutput(opts: {
  frames?: number
  vocal?: (i: number) => boolean
  face?: (i: number) => boolean
  lipGap?: (i: number) => number
  peakOffset?: number | null
  windowPeak?: (startFrame: number) => number | null
  jawOpen?: (i: number) => number
  repeatedFrame?: (i: number) => boolean
} = {}): LipSyncWorkerOutput {
  const n = opts.frames ?? 150
  const vocal = opts.vocal ?? ((i: number) => i >= 10 && i < 140)
  const face = opts.face ?? (() => true)
  const lip = opts.lipGap ?? ((i: number) => (vocal(i) ? 0.1 + 0.08 * Math.sin(i / 2) : 0.02))
  const windows: LipSyncWorkerOutput['syncWindows'] & object = []
  for (let s = 0; s + 16 <= n; s += 4) {
    if (![...Array(16).keys()].every((k) => face(s + k))) continue
    const p = opts.windowPeak ? opts.windowPeak(s) : opts.peakOffset === undefined ? T.baselineOffsetFrames : opts.peakOffset
    const sims = curve(p)
    const best = sims.indexOf(Math.max(...sims))
    const sorted = [...sims].sort((a, b) => a - b)
    windows.push({
      startFrame: s,
      startSec: s / 25,
      endSec: (s + 16) / 25,
      simAtZero: sims[15]!,
      bestSim: sims[best]!,
      bestOffsetFrames: OFFSETS[best]!,
      medianSim: sorted[15]!,
      vocalDbMean: -20,
      sims,
    })
  }
  const meanCurve = OFFSETS.map((_, j) => (windows.length ? windows.reduce((a, w) => a + w.sims[j]!, 0) / windows.length : null))
  return {
    schemaVersion: 1,
    workerVersion: 'atlas-lipsync-qc-worker/1.0.0',
    status: 'measured',
    inputs: {
      videoPath: 'v.mp4',
      videoSha256: 'a'.repeat(64),
      referenceAudioPath: 'a.wav',
      referenceAudioSha256: 'b'.repeat(64),
      referenceAudioOffsetSec: 0,
      analysisStartSec: 0,
      analysisEndSec: n / 25,
    },
    vocalIsolation: 'stereo_center_spectral_dsp',
    syncAudioSource: 'vocal',
    fps: 25,
    frames: n,
    maxOffsetFrames: 15,
    series: {
      mixDb: Array.from({ length: n }, () => -18),
      vocalDb: Array.from({ length: n }, (_, i) => (vocal(i) ? -20 : -60)),
      face: Array.from({ length: n }, (_, i) => (face(i) ? 1 : 0)),
      lipGap: Array.from({ length: n }, (_, i) => (face(i) ? lip(i) : null)),
      jawOpen: Array.from({ length: n }, (_, i) => (opts.jawOpen ? opts.jawOpen(i) : 0.2 + 0.1 * Math.sin(i / 3))),
      mouthWidth: Array.from({ length: n }, () => 1),
      faces: Array.from({ length: n }, () => 1),
      ...(opts.repeatedFrame ? { repeatedFrame: Array.from({ length: n }, (_, i) => opts.repeatedFrame!(i)) } : {}),
    },
    syncWindows: windows,
    globalOffsetCurve: { offsetsFrames: OFFSETS, meanSim: meanCurve },
    timingsSec: { total: 30, face: 7, sync: 22 },
  }
}

const classify = (output: LipSyncWorkerOutput, profile = CALIBRATED, mode: 'observe' | 'enforce' = 'enforce') =>
  classifyLipSyncMeasurement({ output, profile, mode, nowIso: '2026-11-30T12:00:00.000Z' })

describe('Atlas LipSync QC — classificação', () => {
  it('falha do avaliador nunca reprova o vídeo', () => {
    const r = classify({ schemaVersion: 1, workerVersion: 'w', status: 'evaluator_failed', error: 'boom' })
    expect(r.status).toBe('evaluator_failed')
    expect(r.wouldRejectInEnforce).toBe(false)
    expect(r.error).toBe('boom')
    expect(lipSyncBlocksArtisticApproval(r)).toBe(false)
  })

  it('aprova correspondência no deslocamento natural e expõe métricas brutas (sem porcentagem inventada)', () => {
    const r = classify(makeOutput())
    expect(r.status).toBe('approved')
    expect(r.metrics?.globalPeakOffsetFrames).toBe(T.baselineOffsetFrames)
    expect(r.metrics?.offsetVsBaselineMs).toBe(0)
    expect(r.metrics?.globalProminence).toBeGreaterThan(T.minGlobalProminence)
    expect(JSON.stringify(r)).not.toMatch(/score|%"/)
  })

  it('identifica boca adiantada e atrasada pelo sinal do deslocamento', () => {
    const early = classify(makeOutput({ peakOffset: T.baselineOffsetFrames + 8 }))
    expect(early.status).toBe('rejected')
    expect(early.findings.map((f) => f.code)).toContain('LIPS_EARLY')
    expect(early.metrics?.offsetVsBaselineMs).toBe(320)
    const late = classify(makeOutput({ peakOffset: T.baselineOffsetFrames - 8 }))
    expect(late.findings.map((f) => f.code)).toContain('LIPS_LATE')
  })

  it('reprova quando não há correspondência em nenhum deslocamento (áudio de outra cena)', () => {
    const r = classify(makeOutput({ peakOffset: null }))
    expect(r.status).toBe('rejected')
    expect(r.findings[0]?.code).toBe('NO_AUDIOVISUAL_CORRESPONDENCE')
  })

  it('diagnostica deslocamento grande pela faixa estendida, sem mudar a decisão calibrada', () => {
    const wide = Array.from({ length: 61 }, (_, i) => i - 30)
    const out = makeOutput({ peakOffset: null })
    const peak = -23
    for (const w of out.syncWindows!) {
      w.sims = wide.map((d) => 0.3 + 0.2 * Math.exp(-((d - peak) ** 2) / 6))
    }
    out.globalOffsetCurve = { offsetsFrames: wide, meanSim: wide.map(() => null) }
    const r = classify(out)
    expect(r.status).toBe('rejected')
    const f = r.findings.find((x) => x.code === 'NO_AUDIOVISUAL_CORRESPONDENCE')!
    expect(f.message).toMatch(/atrasada ≈ 1000 ms/)
    expect(f.metrics?.extendedOffsetVsBaselineMs).toBe(-1000)
  })

  it('reprova boca fechada durante o canto, com intervalo', () => {
    const r = classify(makeOutput({ lipGap: () => 0.005 }))
    expect(r.status).toBe('rejected')
    const f = r.findings.find((x) => x.code === 'MOUTH_CLOSED_WHILE_SINGING')
    expect(f).toBeDefined()
    expect(f!.startSec).toBeCloseTo(0.4, 2)
    expect(f!.endSec).toBeCloseTo(5.6, 2)
  })

  it('não penaliza nota sustentada: boca aberta, estável, com a micro-variação do vibrato', () => {
    const r = classify(makeOutput({ lipGap: (i) => (i >= 10 && i < 140 ? 0.3 + 0.025 * Math.sin(i * 1.3) : 0.02) }))
    const codes = r.findings.map((f) => f.code)
    expect(codes).not.toContain('MOUTH_CLOSED_WHILE_SINGING')
    expect(codes).not.toContain('MOUTH_FROZEN_WHILE_SINGING')
    expect(r.status).toBe('approved')
  })

  it('nota sustentada com lábios estáveis mas mandíbula viva não é boca congelada (caso real V06)', () => {
    const r = classify(makeOutput({ lipGap: (i) => (i >= 10 && i < 140 ? 0.19 + 0.005 * Math.sin(i) : 0.02) }))
    expect(r.findings.map((f) => f.code)).not.toContain('MOUTH_FROZEN_WHILE_SINGING')
  })

  it('reprova boca imóvel (quadro congelado) mesmo aberta quando há repetição de quadros', () => {
    const r = classify(makeOutput({ lipGap: () => 0.25, jawOpen: () => 0.3, repeatedFrame: (i) => i >= 10 && i < 140 }))
    expect(r.status).toBe('rejected')
    expect(r.findings.map((f) => f.code)).toContain('MOUTH_FROZEN_WHILE_SINGING')
    expect(r.diagnosis?.probableCause).toBe('singer_not_singing')
  })

  it('não reprova vogal sustentada aberta sem quadros repetidos e separa sincronização parcial de aprovação integral', () => {
    const sustained = classify(makeOutput({ lipGap: () => 0.25, jawOpen: () => 0.3, repeatedFrame: () => false }))
    expect(sustained.findings.map((f) => f.code)).not.toContain('MOUTH_FROZEN_WHILE_SINGING')

    const partial = classify(makeOutput({ windowPeak: (s) => (s >= 60 && s < 100 ? null : T.baselineOffsetFrames) }))
    expect(partial.status).toBe('partial_sync')
    expect(partial.findings.map((f) => f.code)).toContain('LOCAL_SYNC_LOSS')
  })

  it('aponta perda local de sincronia por intervalo', () => {
    const r = classify(makeOutput({ windowPeak: (s) => (s >= 60 && s < 100 ? null : T.baselineOffsetFrames) }))
    const local = r.findings.find((f) => f.code === 'LOCAL_SYNC_LOSS')
    expect(local).toBeDefined()
    expect(local!.startSec).toBeGreaterThanOrEqual(2.4)
    expect(local!.endSec).toBeLessThanOrEqual(4.8)
  })

  it('marca movimento labial durante pausa vocal como aviso', () => {
    const r = classify(
      makeOutput({
        vocal: (i) => (i >= 5 && i < 60) || (i >= 100 && i < 145),
        lipGap: (i) => 0.1 + 0.15 * Math.sin(i),
      }),
    )
    const f = r.findings.find((x) => x.code === 'LIP_MOTION_DURING_PAUSE')
    expect(f?.severity).toBe('warn')
  })

  it('rosto ausente durante a voz é inconclusivo, nunca aprovado', () => {
    const r = classify(makeOutput({ face: (i) => i < 30 }))
    expect(r.status).toBe('inconclusive')
    expect(r.findings.map((f) => f.code)).toContain('FACE_LOST')
    expect(r.reasons.join(' ')).toMatch(/Rosto rastreado/)
  })

  it('sem voz é inconclusivo', () => {
    const r = classify(makeOutput({ vocal: () => false }))
    expect(r.status).toBe('inconclusive')
    expect(r.findings.map((f) => f.code)).toContain('NO_VOCAL_ACTIVITY')
  })

  it('perfil sem calibração nunca aprova nem reprova, mas registra o que o modo enforce faria', () => {
    const r = classify(makeOutput({ peakOffset: null }), UNCALIBRATED)
    expect(r.status).toBe('inconclusive')
    expect(r.wouldRejectInEnforce).toBe(true)
    expect(r.profileCalibrated).toBe(false)
  })

  it('modo observação registra a reprovação sem bloquear; enforce bloqueia', () => {
    const observed = classify(makeOutput({ peakOffset: null }), CALIBRATED, 'observe')
    expect(observed.status).toBe('rejected')
    expect(lipSyncBlocksArtisticApproval(observed)).toBe(false)
    const enforced = classify(makeOutput({ peakOffset: null }), CALIBRATED, 'enforce')
    expect(lipSyncBlocksArtisticApproval(enforced)).toBe(true)
  })

  it('perfil calibrado em LTX-2.5 não dá veredito para vídeo LTX-2.3 ou modelo não identificado (medições preservadas)', () => {
    expect(lipSyncQcProfileForModel(CALIBRATED, 'ltx-2.5')).toBe(CALIBRATED)
    const unknown = lipSyncQcProfileForModel(CALIBRATED, null)
    expect(unknown.calibratedAtIso).toBeNull()
    expect(unknown.enforcementValidated).toBe(false)
    expect(unknown.basis).toMatch(/não identificado/)
    const ltx23 = lipSyncQcProfileForModel(CALIBRATED, 'ltx-2.3')
    expect(ltx23.calibratedAtIso).toBeNull()
    expect(ltx23.enforcementValidated).toBe(false)
    const r = classify(makeOutput({ peakOffset: null }), ltx23)
    expect(r.status).toBe('inconclusive')
    expect(r.wouldRejectInEnforce).toBe(true)
    expect(r.metrics?.globalProminence).not.toBeNull()
  })

  it('chave de cache depende de vídeo, áudio, versão do avaliador e perfil', () => {
    const k = lipSyncQcCacheKey({ videoSha256: 'v', referenceAudioSha256: 'a', evaluatorVersion: 'w1', profileId: 'p1' })
    expect(k).not.toBe(lipSyncQcCacheKey({ videoSha256: 'v', referenceAudioSha256: 'a', evaluatorVersion: 'w2', profileId: 'p1' }))
    expect(k).not.toBe(lipSyncQcCacheKey({ videoSha256: 'v', referenceAudioSha256: 'a', evaluatorVersion: 'w1', profileId: 'p2' }))
  })

  it('atividade vocal preenche respirações curtas e descarta ruído isolado', () => {
    const db = Array.from({ length: 100 }, (_, i) => (i < 40 || (i >= 45 && i < 90) ? -20 : -60))
    db[99] = -20
    const act = detectVocalActivity(db, 25, T)
    expect(act.slice(40, 45).every(Boolean)).toBe(true)
    expect(act[99]).toBe(false)
  })
})
